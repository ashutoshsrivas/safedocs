import { DocumentContract } from './document-contract';

export { DocumentContract } from './document-contract';
export * from './types';

/** fabric-chaincode-node loads this list; the first entry is the default contract. */
export const contracts: (typeof DocumentContract)[] = [DocumentContract];
