// Public surface of @sendhook/core. Every export is listed by name (no `export *`), so
// adding to the surface is always a deliberate, reviewable change.

export { errorCodes, isSendhookError, SendhookError } from "./errors.ts";
export type { ErrorCode, SendhookErrorOptions } from "./errors.ts";

export { idPrefixes, isId, newId, parseId } from "./ids.ts";
export type {
  ApiKeyId,
  AttemptId,
  DeliveryId,
  EndpointId,
  EventTypeId,
  Id,
  IdPrefix,
  MessageId,
  NewIdOptions,
  ProjectId,
  RequestId,
  SessionId,
  TenantId,
} from "./ids.ts";

export type { RandomBytes } from "./random.ts";

export { Redacted } from "./redacted.ts";

export { SecretBox } from "./secret-box.ts";
export type { EncryptionKey, SecretBoxOptions } from "./secret-box.ts";

export {
  apiKeyDisplayPrefix,
  generateApiKey,
  generateEndpointSecret,
  hashToken,
  isWellFormedApiKey,
} from "./tokens.ts";
export type { TokenOptions } from "./tokens.ts";

export {
  checkEndpointUrl,
  isBlockedAddress,
  isEventTypeName,
  isTenantExternalId,
  maxEndpointUrlLength,
  maxEventTypeNameLength,
} from "./validation.ts";
export type { EndpointUrlOptions, EndpointUrlProblem } from "./validation.ts";
