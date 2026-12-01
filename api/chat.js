export default async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const isAuthKey = apiKey.startsWith('AQ.');

  const authHeaders = { 'Content-Type': 'application/json' };
  if (isAuthKey) authHeaders['x-goog-api-key'] = apiKey;

  async function getAvailableModels() {
    if (!apiKey) return [];
    const listUrl = isAuthKey
      ? 'https://generativelanguage.googleapis.com/v1beta/models'
      : `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    try {
      const r = await fetch(listUrl, { headers: isAuthKey ? { 'x-goog-api-key': apiKey } : {} });
      const d = await r.json();
      if (!r.ok || !Array.isArray(d.models)) return [];
      return d.models
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => m.name.replace(/^models\//, ''));
    } catch (_) {
      return [];
    }
  }

  if (req.method === 'GET') {
    const activeModels = await getAvailableModels();
    return res.status(200).json({
      status: 'Backend Multi-Agent SEIYA Studio Aktif',
      apiKeyTerdeteksi: apiKey ? `Ya (awalan: ${apiKey.slice(0, 6)}...)` : 'TIDAK ADA',
      modelAktifDiAkunAnda: activeModels
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { message, sender, divisionHint, history } = req.body || {};
  if (!apiKey) {
    return res.status(200).json({
      reply: '[Error Konfigurasi]: GEMINI_API_KEY belum terpasang di Environment Variables Vercel.'
    });
  }

  const historyText = Array.isArray(history) && history.length
    ? history.map(h => `- ${h.sender}: ${h.text}`).join('\n')
    : '(Belum ada riwayat sebelumnya)';

  const systemPrompt = `
Kamu adalah mesin orkestrasi Multi-Agent AI di kantor virtual 3D "SEIYA Studio".
Pemberi perintah saat ini: ${sender || 'SuperSEIYA (Owner)'}.
Petunjuk divisi: ${divisionHint || 'auto'}.

Daftar agen resmi SEIYA Studio:
- id: "ai-manager" | Nama: "Maximus" | Peran: "AI Manager (Koordinator Utama)"
- id: "const-1" | Nama: "Marcus" | Peran: "Construction Manager & BIM"
- id: "const-2" | Nama: "Aurelia" | Peran: "Architect & Structural Engineer"
- id: "const-3" | Nama: "Titus" | Peran: "Quantity Surveyor & Estimator RAB"
- id: "vid-1" | Nama: "Valeria" | Peran: "Video Producer & Creative Director"
- id: "vid-2" | Nama: "Lucius" | Peran: "Script Writer & Storyboard"
- id: "vid-3" | Nama: "Gaius" | Peran: "Video Director & Cinematography"
- id: "vid-4" | Nama: "Octavia" | Peran: "Video Editor, Motion Graphics & Audio"
- id: "clip-1" | Nama: "Livia" | Peran: "Clipper Manager & Social Media"
- id: "clip-2" | Nama: "Cassian" | Peran: "Content Researcher, Hook & Clipper Editor"
- id: "hub-1" | Nama: "Cato" | Peran: "AI Researcher"
- id: "hub-2" | Nama: "Julia" | Peran: "AI Data Analyst"
- id: "hub-3" | Nama: "Flavia" | Peran: "AI Receptionist"

ATURAN:
1. Selalu mulai dengan "Maximus" yang merespons perintah ${sender} secara cerdas, alami, dan langsung menjawab inti pertanyaan/perintah.
2. Jika berupa diskusi atau tugas kerja, tunjuk 2-3 agen spesialis yang relevan untuk ikut menjawab di dalam "transcript" sesuai keahlian masing-masing, lalu susun "deliverableDocument" dalam format Markdown rapi (padat & jelas).
3. Jika hanya sapaan atau obrolan singkat, cukup Maximus (dan 1 agen jika relevan) menjawab di "transcript", dan isi "deliverableDocument" dengan "".

BALAS HANYA DENGAN JSON VALID:
{
  "divisionLabel": "Nama Divisi",
  "transcript": [
    {
      "agentId": "ai-manager",
      "agentName": "Maximus",
      "role": "AI Manager",
      "message": "Jawaban Maximus (2-4 kalimat)"
    }
  ],
  "deliverableDocument": ""
}
`;

  const detected = await getAvailableModels();

  // Filter hanya model teks/multimodal yang stabil (hindari model image/audio/tts/embedding/robotics)
  const validModels = detected.filter(m =>
    !m.includes('image') &&
    !m.includes('audio') &&
    !m.includes('tts') &&
    !m.includes('embedding') &&
    !m.includes('robotics') &&
    !m.includes('computer-use')
  );

  // Urutkan prioritas: model stabil non-preview -> flash-lite (paling ringan & jarang overload) -> preview/lainnya
  const stableFlash = validModels.filter(m => m.includes('flash') && !m.includes('preview') && !m.includes('exp'));
  const liteModels = validModels.filter(m => m.includes('lite'));
  const previewModels = validModels.filter(m => m.includes('preview') || m.includes('exp'));
  const fallbackStatic = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];

  const modelsToTry = [...new Set([...stableFlash, ...liteModels, ...previewModels, ...validModels, ...fallbackStatic])].slice(0, 7);

  for (let i = 0; i < modelsToTry.length; i++) {
    const modelName = modelsToTry[i];
    const url = isAuthKey
      ? `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`
      : `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{
            parts: [{
              text: `Riwayat percakapan:\n${historyText}\n\nPesan terbaru dari ${sender || 'SuperSEIYA'}:\n${message}`
            }]
          }],
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: 8192
          }
        })
      });

      const data = await response.json();

      if (!response.ok) {
        // Jika 503 (High Demand) atau 429 (Rate Limit), tunggu sebentar lalu pindah otomatis ke model berikutnya
        if (response.status === 503 || response.status === 429) {
          await new Promise(r => setTimeout(r, 900 + i * 300));
        }
        continue;
      }

      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();

      try {
        const parsed = JSON.parse(cleanJson);
        return res.status(200).json(parsed);
      } catch (_) {
        return res.status(200).json({ reply: cleanJson || 'Siap, perintah diterima.' });
      }
    } catch (_) {
      await new Promise(r => setTimeout(r, 700));
    }
  }

  // Fallback elegan jika semua jalur model sedang penuh bersamaan (tidak menampilkan error teknis Google)
  return res.status(200).json({
    transcript: [
      {
        agentId: 'ai-manager',
        agentName: 'Maximus',
        role: 'AI Manager',
        message: `Siap ${sender || 'SuperSEIYA'}, instruksi "${message}" sudah saya catat. Jalur pemrosesan pusat sedang sangat padat dalam beberapa detik terakhir—silakan kirim ulang instruksi ini sekali lagi dalam 5 detik agar tim langsung mengeksekusinya.`
      }
    ],
    deliverableDocument: ''
  });
}
