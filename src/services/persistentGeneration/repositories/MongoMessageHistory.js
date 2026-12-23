import { BaseListChatMessageHistory } from '@langchain/core/chat_history';

export class MongoMessageHistory extends BaseListChatMessageHistory {
  constructor(repository, ownerId, conversationId, limit = 20) {
    super();
    this.repository = repository;
    this.ownerId = ownerId;
    this.conversationId = conversationId;
    this.limit = limit;
    this.lc_namespace = ['persistent_generation', 'mongodb_message_history'];
  }

  async getMessages() {
    const { messages } = await this.repository.getMemoryWindow({
      ownerId: this.ownerId, conversationId: this.conversationId, limit: this.limit
    });
    return messages;
  }

  async addMessage() {
    throw new Error('Messages must be committed with their execution');
  }

  async addMessages() {
    throw new Error('Messages must be committed with their execution');
  }

  async clear() {
    throw new Error('Message deletion requires an approved retention policy');
  }
}
