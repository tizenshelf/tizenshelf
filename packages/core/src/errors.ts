// The error type every core function rejects or throws: an Error with a stable `code`.
// Written for TizenShelf (GPL-3.0).

export interface CodedError extends Error {
  code: string;
}

export function codedError(code: string, message: string): CodedError {
  const error = new Error(message) as CodedError;
  error.code = code;
  return error;
}
