/**
 * @myvenus-summits/omnichannel
 *
 * Omnichannel messaging module for NestJS
 * Supports WhatsApp, Instagram, LINE and more
 *
 * @version 1.0.0
 * @breaking-change v1.0.0: Entities removed. Use interfaces and inject repositories.
 */

// Module
export * from './omnichannel.module';

// Interfaces (includes entity interfaces and repository interfaces)
export * from './interfaces';

// Types
export * from './types';

// DTOs
export * from './dto';

// Services
export * from './services';

// Twilio
export * from './twilio';

// Adapters
export * from './adapters';

// Providers — Nest 에 기대지 않는 공급사 모듈(WhatsApp Cloud API · 오류 분류)
export * from './providers';

// Gateways
export * from './gateways';

// Controllers
export * from './controllers';
