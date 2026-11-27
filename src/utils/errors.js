'use strict';

class AppError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode=500]
   * @param {string} [code='INTERNAL_ERROR']
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    Error.captureStackTrace(this, this.constructor);
  }
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Internal server error';

  if (err instanceof AppError) {
    status = err.statusCode;
    code = err.code;
    message = err.message;
  } else if (err && err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Invalid JSON request body';
  } else if (err && err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request payload too large';
  } else if (err && err.code === 'ERR_SQLITE_ERROR') {
    if (err.errcode === 2067 || /UNIQUE constraint failed/i.test(err.message || '')) {
      status = 409;
      code = 'CONFLICT';
      message = 'Resource already exists';
    } else if (
      [275, 787, 1299].includes(err.errcode) ||
      /CHECK|FOREIGN KEY|NOT NULL/i.test(err.message || '')
    ) {
      status = 400;
      code = 'CONSTRAINT_ERROR';
      message = err.message;
    }
  }

  return res.status(status).json({ error: message, code });
}

module.exports = {
  AppError,
  asyncHandler,
  errorHandler
};
