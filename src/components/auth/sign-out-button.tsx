import { signOutAction } from '@/app/actions/auth-actions';

export function SignOutButton({ csrfToken }: { csrfToken: string }) {
  return (
    <form action={signOutAction}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <button
        type="submit"
        className="text-sm text-muted-strong transition-colors hover:text-gold-300"
      >
        Sign out
      </button>
    </form>
  );
}
