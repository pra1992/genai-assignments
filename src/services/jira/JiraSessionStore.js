import crypto from 'crypto';

export class JiraSessionStore {
  constructor(ttlMinutes = 30) {
    const configuredKey = process.env.JIRA_SESSION_ENCRYPTION_KEY;
    this.key = configuredKey
      ? crypto.createHash('sha256').update(configuredKey).digest()
      : crypto.randomBytes(32);
    this.ttlMilliseconds = ttlMinutes * 60 * 1000;
    this.sessions = new Map();
    setInterval(() => this.cleanupExpired(), 5 * 60 * 1000).unref();
  }

  create(config) {
    const sessionId = crypto.randomUUID();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = JSON.stringify(config);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    this.sessions.set(sessionId, {
      expiresAt: Date.now() + this.ttlMilliseconds,
      payload: `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`
    });

    return {
      sessionId,
      expiresAt: new Date(this.sessions.get(sessionId).expiresAt).toISOString()
    };
  }

  get(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(sessionId);
      return null;
    }

    const [ivValue, authTagValue, encryptedValue] = session.payload.split('.');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(ivValue, 'base64')
    );
    decipher.setAuthTag(Buffer.from(authTagValue, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, 'base64')),
      decipher.final()
    ]);
    return JSON.parse(decrypted.toString('utf8'));
  }

  delete(sessionId) {
    this.sessions.delete(sessionId);
  }

  update(sessionId, updates) {
    const config = this.get(sessionId);
    if (!config) return false;

    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = JSON.stringify({ ...config, ...updates });
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    session.payload =
      `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
    this.sessions.set(sessionId, session);
    return true;
  }

  cleanupExpired() {
    const now = Date.now();
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.expiresAt <= now) this.sessions.delete(sessionId);
    }
  }
}
