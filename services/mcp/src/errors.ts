/**
 * Error whose message is safe to show the model: what was wrong with the input
 * or why a policy refused it. Any other error reaches the model as a generic
 * message and is logged in full.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}
