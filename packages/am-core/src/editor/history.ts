/**
 * Immutable undo/redo history stack with transaction-key coalescing so rapid
 * interactive edits (slider drags, canvas gizmo drags, color pickers) collapse
 * into a single undo step.
 */
export class EditorHistory<T> {
  private _past: T[] = [];
  private _present: T;
  private _future: T[] = [];
  private readonly maxStates: number;
  public readonly coalesceMs: number;
  private activeTxKey: string | null = null;
  private lastPushTime = 0;

  constructor(initial: T, maxStates = 100, coalesceMs = 750) {
    this._present = initial;
    this.maxStates = Math.max(0, Math.floor(maxStates));
    this.coalesceMs = Math.max(0, coalesceMs);
  }

  get present(): T {
    return this._present;
  }

  get canUndo(): boolean {
    return this._past.length > 0;
  }

  get canRedo(): boolean {
    return this._future.length > 0;
  }

  get undoCount(): number {
    return this._past.length;
  }

  get redoCount(): number {
    return this._future.length;
  }

  /**
   * Record a new editor state. If `txKey` is non-empty and matches the active
   * transaction key within `coalesceMs`, replaces `present` in place without
   * pushing another snapshot onto `past`. Always clears `future`.
   */
  push(next: T, txKey?: string): T {
    const now = Date.now();
    const key = txKey !== undefined && txKey.length > 0 ? txKey : null;
    const canCoalesce =
      key !== null &&
      this.activeTxKey === key &&
      now - this.lastPushTime <= this.coalesceMs;

    if (canCoalesce) {
      this._present = next;
      this._future = [];
      this.lastPushTime = now;
      return this._present;
    }

    if (this.maxStates > 0) {
      this._past.push(this._present);
      if (this._past.length > this.maxStates) {
        this._past.splice(0, this._past.length - this.maxStates);
      }
    }

    this._present = next;
    this._future = [];
    this.activeTxKey = key;
    this.lastPushTime = key !== null ? now : 0;
    return this._present;
  }

  /**
   * Explicitly end the current coalescing transaction so the next `push` starts
   * a fresh undo snapshot even if it reuses the same `txKey`.
   */
  commitTransaction(): void {
    this.activeTxKey = null;
    this.lastPushTime = 0;
  }

  /**
   * Step backward one snapshot. Returns the restored state, or `null` if empty.
   */
  undo(): T | null {
    if (this._past.length === 0) {
      return null;
    }
    const previous = this._past.pop()!;
    this._future.push(this._present);
    this._present = previous;
    this.commitTransaction();
    return this._present;
  }

  /**
   * Step forward one snapshot. Returns the restored state, or `null` if empty.
   */
  redo(): T | null {
    if (this._future.length === 0) {
      return null;
    }
    const next = this._future.pop()!;
    if (this.maxStates > 0) {
      this._past.push(this._present);
      if (this._past.length > this.maxStates) {
        this._past.splice(0, this._past.length - this.maxStates);
      }
    }
    this._present = next;
    this.commitTransaction();
    return this._present;
  }

  /**
   * Clear all undo/redo history and replace `present` with `state`.
   */
  reset(state: T): void {
    this._past = [];
    this._future = [];
    this._present = state;
    this.commitTransaction();
  }
}
