import { ReadyPrompt } from '../readyPrompt';

// Need to fake timers as we want to assert they fire correctly.
jest.useFakeTimers();

describe('ReadyPrompt: network latency vs. the 10s window', () => {
  let readyPrompt: ReadyPrompt;
  let testSockets: any[] = [];
  let callback = jest.fn();

  beforeEach(() => {
    testSockets = [];
    for (let i = 1; i <= 6; i++) {
      testSockets.push({
        request: { user: { username: i.toString() } },
        emit: jest.fn(),
      });
    }

    readyPrompt = new ReadyPrompt();
    callback = jest.fn();
  });

  it("does not drop a genuine Accept clicked well within the player's own visible countdown, once ordinary round-trip latency is accounted for", () => {
    readyPrompt.createReadyPrompt(
      testSockets,
      'Game starting!',
      'text',
      callback,
    );
    const promptId = testSockets[0].emit.mock.calls[0][1].promptId;

    // The server's deadline starts ticking the instant createReadyPrompt()
    // ran, above -- before the message even left the server. Model a
    // modest, realistic round trip: 300ms for the prompt to reach the
    // browser, 300ms for the player's click to get back. Neither number is
    // extreme for a mobile/VPN/international connection, or a server
    // that's briefly busy with something else.
    const emitLatencyMs = 300;
    const replyLatencyMs = 300;

    // The player is not slow, distracted, or indecisive: they read the
    // popup and click Accept with 200ms still showing on their OWN
    // on-screen countdown (they used 9800 of the 10000ms their popup
    // displayed to them).
    const clientVisibleReactionMs = 9800;
    expect(clientVisibleReactionMs).toBeLessThan(10_000); // they beat their own timer

    const totalRoundTripMs =
      emitLatencyMs + clientVisibleReactionMs + replyLatencyMs; // 10400ms
    // This exceeds the client-visible 10s window, which is exactly why the
    // old code (no server-side grace period) dropped this reply: its
    // deadline was exactly 10000ms. With the fix's grace period, the
    // server now waits longer than what it tells the client, specifically
    // to absorb round trips like this one.
    expect(totalRoundTripMs).toBeGreaterThan(10_000);

    jest.advanceTimersByTime(totalRoundTripMs);
    readyPrompt.clientReply(testSockets[0].request.user.username, {
      promptId,
      accept: true,
    });
    for (let i = 1; i < testSockets.length; i++) {
      readyPrompt.clientReply(testSockets[i].request.user.username, {
        promptId,
        accept: true,
      });
    }

    expect(callback).toHaveBeenCalledWith(
      true,
      ['1', '2', '3', '4', '5', '6'],
      [],
    );
  });

  it('still times out a player who never replies at all, beyond the grace period', () => {
    readyPrompt.createReadyPrompt(
      testSockets,
      'Game starting!',
      'text',
      callback,
    );
    const promptId = testSockets[0].emit.mock.calls[0][1].promptId;

    for (let i = 1; i < testSockets.length; i++) {
      readyPrompt.clientReply(testSockets[i].request.user.username, {
        promptId,
        accept: true,
      });
    }

    // Player "1" never replies at all (not a latency case -- genuinely
    // absent). The grace period delays, but does not remove, the timeout.
    expect(callback).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(callback).toHaveBeenCalledWith(
      false,
      ['2', '3', '4', '5', '6'],
      ['1'],
    );
  });
});
