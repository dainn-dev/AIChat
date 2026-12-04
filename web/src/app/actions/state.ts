/** What a form's Server Action returns to `useActionState`. */
export interface FormState {
  error?: string;
  ok?: string;
  /**
   * What the user typed (never passwords), so a failed submit does not empty
   * the form: React resets a form after its action runs.
   */
  values?: Record<string, string>;
}

export const initialState: FormState = {};
