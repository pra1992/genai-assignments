import fetch from 'node-fetch'
import { RoutingMetadata } from '../schemas'

export interface GroqResponse {
  content: string
  model?: string
  promptTokens: number
  completionTokens: number
  routing?: RoutingMetadata
}

export class GroqHttpError extends Error {
  constructor(readonly status: number) {
    super(`Groq API returned HTTP ${status}`)
  }
}

export class GroqClient {
  private apiKey: string
  private baseUrl: string
  private model: string

  constructor(private readonly request: typeof fetch = fetch) {
    this.apiKey = process.env.groq_API_KEY || ''
    this.baseUrl = process.env.groq_API_BASE || 'https://api.groq.com/openai/v1'
    this.model = process.env.groq_MODEL || 'llama3-8b-8192'
    
    if (!this.apiKey) {
      console.warn('groq_API_KEY not found in environment variables')
    }
  }

  async generateTests(systemPrompt: string, userPrompt: string): Promise<GroqResponse> {
    const endpoint = `${this.baseUrl}/chat/completions`
    const requestBody = {
      model: this.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.2
    }

    const response = await this.request(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    })

    if (!response.ok) {
      throw new GroqHttpError(response.status)
    }

    const data = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
      model?: string
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }

    const content = data.choices?.[0]?.message?.content

    if (!content) {
      throw new Error('No content received from Groq API')
    }

    try {
      JSON.parse(content)
    } catch (parseError) {
      throw new Error('Invalid JSON response from Groq API')
    }

    return {
      content,
      model: data.model,
      promptTokens: data.usage?.prompt_tokens || 0,
      completionTokens: data.usage?.completion_tokens || 0
    }
  }
}