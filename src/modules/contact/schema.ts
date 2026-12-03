import { z } from "zod";

export const CONTACT_SUBJECTS = [
  { value: "general", label: "General question" },
  { value: "opportunity", label: "Opportunity information" },
  { value: "coverage", label: "Partnership or coverage" },
  { value: "report", label: "Report a problem" },
  { value: "press", label: "Press or research" },
  { value: "other", label: "Something else" },
] as const;

export type ContactSubject = (typeof CONTACT_SUBJECTS)[number]["value"];

const SUBJECT_VALUES = CONTACT_SUBJECTS.map((entry) => entry.value) as [
  ContactSubject,
  ...ContactSubject[],
];

export const MESSAGE_MIN = 20;
export const MESSAGE_MAX = 2000;

/**
 * One schema validates on the client and on the server. The server result is
 * authoritative; the client copy only exists to fail fast.
 */
export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your name (at least 2 characters).")
    .max(100, "Keep your name under 100 characters."),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, "That email address is too long.")
    .pipe(z.email("Enter a valid email address.")),
  subject: z.enum(SUBJECT_VALUES, { error: "Choose a subject." }),
  message: z
    .string()
    .trim()
    .min(MESSAGE_MIN, `Write at least ${MESSAGE_MIN} characters so we can help.`)
    .max(MESSAGE_MAX, `Keep your message under ${MESSAGE_MAX} characters.`),
  consent: z.literal(true, {
    error: "Confirm that CARAVAN may process this message.",
  }),
  // Honeypot: real users never see or fill this field.
  company: z.string().max(0, "Request rejected.").optional(),
});

export type ContactInput = z.infer<typeof contactSchema>;

export function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  return z.flattenError(error).fieldErrors;
}
