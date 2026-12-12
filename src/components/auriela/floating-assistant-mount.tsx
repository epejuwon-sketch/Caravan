import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getAurielaAvailability } from '@/modules/auriela/contract';
import { FloatingAssistant } from './floating-assistant';

/**
 * Resolves what the panel may honestly claim: whether there is a viewer to charge
 * a turn to, and whether a provider is actually configured. Both answers come
 * from the server, so the browser never decides whether AURIELA is available.
 */
export async function FloatingAssistantMount() {
  const viewer = await loadViewer();
  const availability = getAurielaAvailability();

  const signedIn = viewer.status === 'authenticated';

  return (
    <FloatingAssistant
      signedIn={signedIn}
      csrfToken={signedIn ? await getCsrfToken() : ''}
      availability={availability}
    />
  );
}
