import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client required for speechMetadata and speechConfig
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_VOICES = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);

function resolvePrebuiltVoice(name?: string): 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' {
  if (name && ALLOWED_VOICES.has(name)) {
    return name as 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  }
  return 'Kore';
}

function getApiErrorStatus(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API key is missing or invalid. Please check Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Speech generation rate limit reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 500,
    message: msg || 'Speech synthesis failed on server.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Single-speaker TTS endpoint supporting 55 character voices & native Uzbek/world languages
  app.post('/api/tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in server environment.',
        });
        return;
      }

      const {
        text,
        prebuiltVoice,
        language,
        stylePrompt,
        useDesignModel,
      } = req.body as {
        text?: string;
        prebuiltVoice?: string;
        language?: string;
        stylePrompt?: string;
        useDesignModel?: boolean;
      };

      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!cleanText || cleanText.length > 2500) {
        res.status(400).json({
          error: 'Text must be between 1 and 2500 characters.',
        });
        return;
      }

      const voiceName = resolvePrebuiltVoice(prebuiltVoice);
      const langNote = language
        ? `Speak in authentic, crystal-clear native ${language} pronunciation as a native speaker from that region. If multiple languages (such as Uzbek and English/Russian/Turkish) appear together, pronounce each word naturally in its own native accent.`
        : 'Speak clearly and naturally in the exact language of the text.';
      const combinedStyle = [langNote, stylePrompt].filter(Boolean).join(' ');

      const model = useDesignModel ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

      const response = await ttsAi.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: combinedStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'No audio stream returned by speech model.' });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (err) {
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  // Dual-speaker Dialogue TTS endpoint using gemini-3.8-flash-tts
  app.post('/api/dialogue', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in server environment.',
        });
        return;
      }

      const {
        lines,
        speakerA,
        speakerB,
        language,
      } = req.body as {
        lines?: Array<{ speaker: string; text: string; style?: string }>;
        speakerA?: { name: string; prebuiltVoice: string; style: string };
        speakerB?: { name: string; prebuiltVoice: string; style: string };
        language?: string;
      };

      if (!Array.isArray(lines) || lines.length === 0 || lines.length > 16) {
        res.status(400).json({ error: 'Provide between 1 and 16 dialogue lines.' });
        return;
      }

      const nameA = (speakerA?.name || 'Speaker A').slice(0, 40);
      const nameB = (speakerB?.name || 'Speaker B').slice(0, 40);
      const voiceA = resolvePrebuiltVoice(speakerA?.prebuiltVoice);
      const voiceB = resolvePrebuiltVoice(speakerB?.prebuiltVoice);

      const langDirective = language
        ? `Native ${language} pronunciation with natural cadence and seamless bilingual reading where needed.`
        : 'Natural native diction.';

      const parts = lines
        .filter((line) => typeof line.text === 'string' && line.text.trim().length > 0)
        .map((line) => {
          const isA = line.speaker === nameA;
          const activeName = isA ? nameA : nameB;
          const baseStyle = isA ? speakerA?.style : speakerB?.style;
          return {
            text: `${activeName}: ${line.text.trim()}`,
            speechMetadata: {
              speaker: activeName,
              style: [langDirective, baseStyle, line.style].filter(Boolean).join(' '),
            },
          };
        });

      if (parts.length === 0) {
        res.status(400).json({ error: 'Dialogue lines cannot be empty.' });
        return;
      }

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-tts',
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                {
                  speaker: nameA,
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: voiceA },
                  },
                },
                {
                  speaker: nameB,
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: voiceB },
                  },
                },
              ],
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'No dialogue audio returned by speech model.' });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (err) {
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  // Bilingual dialogue/voiceover writer helper
  app.post('/api/script-assist', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in server environment.',
        });
        return;
      }

      const { topic, language, mode } = req.body as {
        topic?: string;
        language?: string;
        mode?: 'single' | 'dialogue';
      };

      const cleanTopic = typeof topic === 'string' ? topic.trim() : '';
      if (!cleanTopic || cleanTopic.length > 500) {
        res.status(400).json({ error: 'Topic must be between 1 and 500 characters.' });
        return;
      }

      const prompt =
        mode === 'dialogue'
          ? `Write a natural 4-line two-speaker dialogue in ${language || 'Uzbek'} about: "${cleanTopic}". Return ONLY a JSON array of objects with keys "speaker" ("A" or "B") and "text". Keep each line under 25 words.`
          : `Write a natural, expressive 2-3 sentence voiceover script in ${language || 'Uzbek'} about: "${cleanTopic}". Return plain text only.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });

      res.json({ text: response.text ?? '' });
    } catch (err) {
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VOXELIS PRO server running on port ${PORT}`);
  });
}

startServer();
