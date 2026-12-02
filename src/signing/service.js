// Signing Service (Day 1: interface + refusal behaviour. Day 2: live signing).
// The agent NEVER holds the private key. Only this service loads it (from .env),
// and it signs a payment ONLY when both hold:
//   1. The Policy Engine verdict is APPROVE for this exact bill.
//   2. The payment details (payee, amount) match the approved decision exactly.
//
// Anything else → refuse, log the refusal, sign nothing.
// The key is loaded from the environment, never from code, never logged.
