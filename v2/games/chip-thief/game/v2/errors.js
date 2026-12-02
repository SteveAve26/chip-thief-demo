// Chip Thief V2 - the error a GameServer raises (DEV-010). Kept apart from server.js so that a client talking to a
// remote server does not have to load the maths engine.
export class ServerError extends Error {
  // code: 'insufficient' | 'stake' | 'busy' | 'network'. Anything the client cannot tell apart from a lost connection is 'network'.
  constructor(code, message, charged = false) { super(message); this.code = code; this.charged = charged; }
}
