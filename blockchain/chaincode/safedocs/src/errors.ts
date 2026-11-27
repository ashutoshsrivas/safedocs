/**
 * Every error raised by the contract starts with a machine-readable code so the
 * client application can map failures without parsing free text.
 */
export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'FORBIDDEN'
  | 'DOCUMENT_EXISTS'
  | 'HASH_EXISTS'
  | 'NOT_FOUND'
  | 'ALREADY_REVOKED';

export class ContractError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
    this.name = 'ContractError';
  }
}

export const invalid = (message: string): ContractError => new ContractError('INVALID_ARGUMENT', message);
export const forbidden = (message: string): ContractError => new ContractError('FORBIDDEN', message);
export const notFound = (message: string): ContractError => new ContractError('NOT_FOUND', message);
