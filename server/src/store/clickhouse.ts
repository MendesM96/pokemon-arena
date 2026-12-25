// Implemented in step f.
import { MemoryStore } from './memory';
export class ClickHouseStore extends MemoryStore {
  constructor(_cfg: unknown) {
    super();
    throw new Error('ClickHouse store not implemented yet');
  }
}
