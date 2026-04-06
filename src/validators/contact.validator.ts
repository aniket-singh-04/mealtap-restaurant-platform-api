import { z } from "zod";

export const submitPlatformContactSchema = z.object({
  body: z.object({
    email: z.string().trim().email("Enter a valid email address"),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits"),
    message: z
      .string()
      .trim()
      .min(20, "Message must be at least 20 characters")
      .max(2000, "Message must be 2000 characters or fewer"),
  }),
});
