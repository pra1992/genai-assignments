    import { ChatAnthropic } from '@langchain/anthropic'
import { ChatGroq } from '@langchain/groq'
import { ChatOpenAI } from '@langchain/openai'
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages'
import { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { ModelConfig } from './modelRegistry'
import { classifyProviderError, ProviderError } from './errors'

export interface ModelResponse {
  content: string
  model: string
  promptTokens: number
  completionTokens: number
  usageAvailable: boolean
}

export function groqSdkBaseUrl(baseUrl: string): string {
  const suffix = /\/openai\/v1\/?$/
  if (!suffix.test(baseUrl)) throw new Error('LangChain Groq requires groq_API_BASE to end with /openai/v1')
  const sdkBase = baseUrl.replace(suffix, '')
  let url: URL
  try {
    url = new URL(sdkBase)
  } catch {
    throw new Error('groq_API_BASE must be a valid URL')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('groq_API_BASE must be an HTTP(S) URL without credentials, query, or fragment')
  }
  return sdkBase
}

export function createChatModel(model: ModelConfig, env: NodeJS.ProcessEnv): BaseChatModel {
  const options = { model: model.modelId, maxTokens: model.maxOutputTokens, maxRetries: 0 }
  switch (model.provider) {
    case 'groq':
      if (!env.groq_API_KEY?.trim()) throw new ProviderError('provider_configuration')
      return new ChatGroq({
        ...options,
        apiKey: env.groq_API_KEY,
        baseUrl: groqSdkBaseUrl(env.groq_API_BASE || 'https://api.groq.com/openai/v1'),
        temperature: 0.2
      })
    case 'openai':
      if (!env.OPENAI_API_KEY?.trim()) throw new ProviderError('provider_configuration')
      return new ChatOpenAI({ ...options, apiKey: env.OPENAI_API_KEY })
    case 'anthropic':
      if (!env.ANTHROPIC_API_KEY?.trim()) throw new ProviderError('provider_configuration')
      return new ChatAnthropic({ ...options, apiKey: env.ANTHROPIC_API_KEY })
  }
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export class LangChainClient {
  constructor(
    private readonly model: ModelConfig,
    private readonly chatModel: Pick<BaseChatModel, 'invoke'>
  ) {}

  async generateTests(systemPrompt: string, userPrompt: string, signal?: AbortSignal): Promise<ModelResponse> {
    let response: AIMessage
    try {
      response = await this.chatModel.invoke(
        [new SystemMessage(systemPrompt), new HumanMessage(userPrompt)],
        { signal }
      )
    } catch (error) {
      throw classifyProviderError(error)
    }

    if (response.contentBlocks.some(block => block.type === 'refusal') ||
      response.response_metadata.finish_reason === 'content_filter' ||
      response.response_metadata.stop_reason === 'refusal' ||
      typeof response.additional_kwargs.refusal === 'string') {
      throw new ProviderError('refusal')
    }
    const content = typeof response.content === 'string'
      ? response.content
      : response.contentBlocks.filter(block => block.type === 'text').map(block => block.text).join('')
    if (!content.trim()) throw new ProviderError('invalid_output')

    const rawUsage = response.response_metadata.usage
    const groqUsage = rawUsage && typeof rawUsage === 'object' ? rawUsage as Record<string, unknown> : undefined
    const inputTokens = this.model.provider === 'groq'
      ? tokenCount(groqUsage?.prompt_tokens)
      : tokenCount(response.usage_metadata?.input_tokens)
    const outputTokens = this.model.provider === 'groq'
      ? tokenCount(groqUsage?.completion_tokens)
      : tokenCount(response.usage_metadata?.output_tokens)
    const reportedModel = response.response_metadata.model_name ?? response.response_metadata.model
    return {
      content,
      model: typeof reportedModel === 'string' && reportedModel ? reportedModel : this.model.modelId,
      promptTokens: inputTokens ?? 0,
      completionTokens: outputTokens ?? 0,
      usageAvailable: inputTokens !== undefined && outputTokens !== undefined
    }
  }
}
