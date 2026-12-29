import type { UiToSw, SwResponse } from '../shared/protocol';
import { send } from '../shared/send';

export { send };

/** Creates a session; the caller decides how a refusal is reported. */
export async function createSession(name: string): Promise<SwResponse> {
  return send({ type: 'SESSION_CREATE', name });
}