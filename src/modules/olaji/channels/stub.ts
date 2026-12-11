import type { ChannelAdapter, OutboundMessage, SendResult } from './contract';

/**
 * A development stub: the pipeline runs end to end, nothing leaves the machine.
 *
 * It exists so delivery, retries and receipts can be exercised in tests and in a
 * local console without a provider account. It is refused in production, and
 * every delivery it handles is labelled as a stub so no screen can read it as a
 * real notification. Its accepted status says exactly that.
 */
export type StubBehaviour = 'accept' | 'retry' | 'reject';

export type StubAdapter = ChannelAdapter & {
  /** Everything the stub was asked to send, newest last. Never persisted. */
  readonly sent: readonly OutboundMessage[];
  setBehaviour(behaviour: StubBehaviour): void;
};

export function createStubAdapter(channel: 'email' | 'sms' | 'pager'): StubAdapter {
  const sent: OutboundMessage[] = [];
  let behaviour: StubBehaviour = 'accept';
  let counter = 0;

  return {
    name: 'stub',
    channel,
    label: `Development stub (${channel})`,
    stub: true,
    sent,
    setBehaviour(next: StubBehaviour) {
      behaviour = next;
    },

    async send(message: OutboundMessage): Promise<SendResult> {
      sent.push(message);

      if (behaviour === 'retry') {
        return {
          ok: false,
          retryable: true,
          reason: 'Development stub: the simulated provider is temporarily unavailable.',
        };
      }
      if (behaviour === 'reject') {
        return {
          ok: false,
          retryable: false,
          reason: 'Development stub: the simulated provider rejected this destination.',
        };
      }

      counter += 1;
      return {
        ok: true,
        providerMessageId: `stub-${channel}-${counter}`,
        providerStatus: 'stub_accepted',
      };
    },
  };
}
