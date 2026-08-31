export class ProtocolError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "ProtocolError";
  }
}
export function protocolFail(message, options) {
  throw new ProtocolError(message, options);
}
