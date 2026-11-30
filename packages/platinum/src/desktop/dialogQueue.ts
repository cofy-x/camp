import type { DialogOptions, DialogResult } from '../types';

export interface DialogRequest {
  id: number;
  options: DialogOptions;
  resolve: (result: DialogResult) => void;
}

/** The displayed dialog and queued callers each settle their own request. */
export class DialogQueue {
  private requests: DialogRequest[] = [];
  private nextId = 0;

  constructor(private show: (request?: DialogRequest) => void) {}

  open(options: DialogOptions, signal?: AbortSignal): Promise<DialogResult> {
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const cancel = () => request.resolve(null);
      const request: DialogRequest = {
        id: ++this.nextId,
        options,
        resolve: (result) => {
          const index = this.requests.indexOf(request);
          if (index < 0) return;
          this.requests.splice(index, 1);
          signal?.removeEventListener('abort', cancel);
          if (index === 0) this.show(this.requests[0]);
          resolve(signal?.aborted ? null : result);
        },
      };
      signal?.addEventListener('abort', cancel);
      this.requests.push(request);
      if (this.requests.length === 1) this.show(request);
    });
  }

  cancelAll() {
    // Remove the waiting dialogs before dismissing the visible one.
    for (const request of this.requests.slice().reverse())
      request.resolve(null);
  }
}
