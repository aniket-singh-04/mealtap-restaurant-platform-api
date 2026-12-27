import { AppError } from "../utils/AppError";

export class ValidationError extends AppError {
  constructor(message = "Invalid request data") {
    super(message, 400);
  }
}

export class AuthError extends AppError {
  constructor(message = "Authentication failed") {
    super(message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied") {
    super(message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404);
  }
}
