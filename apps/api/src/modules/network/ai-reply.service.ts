import { Injectable, Logger } from '@nestjs/common';
import { conversationScenarios, eq } from '@metawarm/database';
import { DatabaseService } from '../../common/database.service';

export interface GenerateReplyInput {
  incomingMessage: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  scenarioType: string;
  responderAlias: string;
}

@Injectable()
export class AiReplyService {
  private readonly logger = new Logger(AiReplyService.name);

  constructor(private readonly database: DatabaseService) {}

  /**
   * Generates a coherent, contextual automated test reply.
   * Supports Gemini API, OpenAI API, and deterministic scenario-based fallback
   * so 100% of eligible test messages receive a valid contextual reply.
   */
  async generateContextualReply(input: GenerateReplyInput): Promise<string> {
    const provider = (process.env.AI_PROVIDER || 'FALLBACK').toUpperCase();

    if (provider === 'GEMINI' && process.env.GEMINI_API_KEY) {
      try {
        const reply = await this.callGemini(input);
        if (reply) return reply;
      } catch (err) {
        this.logger.warn(`Gemini API fallback triggered: ${(err as Error).message}`);
      }
    }

    if (provider === 'OPENAI' && process.env.OPENAI_API_KEY) {
      try {
        const reply = await this.callOpenAI(input);
        if (reply) return reply;
      } catch (err) {
        this.logger.warn(`OpenAI API fallback triggered: ${(err as Error).message}`);
      }
    }

    return this.contextualFallback(input);
  }

  private buildSystemPrompt(input: GenerateReplyInput): string {
    return [
      `Você é um participante automatizado de testes técnicos da rede autorizada MetaWarm (identificador ${input.responderAlias}).`,
      `Responda em português brasileiro de forma educada, objetiva e coerente com a mensagem recebida e o contexto da conversa.`,
      `Cenário atual: ${input.scenarioType}.`,
      `Mantenha a resposta curta (1 a 2 frases) e transparente como resposta automática de teste técnico.`,
    ].join(' ');
  }

  private async callGemini(input: GenerateReplyInput): Promise<string | null> {
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
    const apiKey = process.env.GEMINI_API_KEY;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const historyText = input.conversationHistory
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Recebida' : 'Respondida'}: ${m.content}`)
      .join('\n');

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${this.buildSystemPrompt(input)}\n\nHistórico:\n${historyText}\n\nMensagem recebida agora: "${input.incomingMessage}"\n\nGere a resposta:`,
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text ? `[Auto-Resposta MetaWarm] ${text}` : null;
  }

  private async callOpenAI(input: GenerateReplyInput): Promise<string | null> {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 120,
        messages: [
          { role: 'system', content: this.buildSystemPrompt(input) },
          ...input.conversationHistory.slice(-6),
          { role: 'user', content: input.incomingMessage },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? `[Auto-Resposta MetaWarm] ${text}` : null;
  }

  private async contextualFallback(input: GenerateReplyInput): Promise<string> {
    const lower = input.incomingMessage.toLowerCase();

    if (lower.includes('olá') || lower.includes('oi') || lower.includes('bom dia') || lower.includes('boa tarde')) {
      return `[Auto-Resposta MetaWarm - ${input.responderAlias}] Olá! Recebemos sua saudação de teste com sucesso. Conexão validada e pronta para continuar.`;
    }
    if (lower.includes('preço') || lower.includes('plano') || lower.includes('valor') || lower.includes('comercial')) {
      return `[Auto-Resposta MetaWarm - ${input.responderAlias}] Obrigado pelo contato comercial! Nossos planos possuem cobrança por número com monitoramento contínuo em tempo real.`;
    }
    if (lower.includes('prazo') || lower.includes('relatório') || lower.includes('entrega')) {
      return `[Auto-Resposta MetaWarm - ${input.responderAlias}] Confirmação registrada: a entrega foi validada e os indicadores já estão disponíveis no painel.`;
    }
    if (lower.includes('obrigado') || lower.includes('encerrar') || lower.includes('tchau')) {
      return `[Auto-Resposta MetaWarm - ${input.responderAlias}] Perfeito! Agradecemos a validação técnica. Sessão de teste concluída com êxito.`;
    }

    const scenarios = await this.database.db
      .select()
      .from(conversationScenarios)
      .where(eq(conversationScenarios.scenarioType, input.scenarioType))
      .limit(1);

    if (scenarios[0]?.fallbackReplies?.length) {
      const idx = input.conversationHistory.length % scenarios[0].fallbackReplies.length;
      return scenarios[0].fallbackReplies[idx];
    }

    const snippet = input.incomingMessage.replace(/\[.*?\]/g, '').trim().slice(0, 80);
    return `[Auto-Resposta MetaWarm - ${input.responderAlias}] Mensagem de teste recebida sobre "${snippet}". Entrega e resposta contextual confirmadas.`;
  }
}
