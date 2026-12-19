import Game, { GameConfig } from '../game';
import { RoomConfig } from '../room';
import { GameMode } from '../gameModes';
import { ReadyPrompt } from '../../../sockets/readyPrompt';
import { RoomCreationType } from '../roomTypes';

jest.mock('../gameWrapper');
jest.mock('../../../models/gameRecord');
jest.mock('../../../models/user');
jest.mock('../../../models/RatingPeriodGameRecord');

jest.useFakeTimers();

describe('Room: disconnect during a pending ready-check', () => {
  let game: Game;
  let readyPrompt: ReadyPrompt;
  let testSockets: any[];

  const timeouts = { default: 0, critMission: 0, assassination: 0 } as any;

  beforeEach(() => {
    readyPrompt = new ReadyPrompt();

    testSockets = [];
    for (let i = 0; i < 6; i++) {
      testSockets.push({
        request: { user: { username: `p${i}` } },
        emit: jest.fn(),
      });
    }

    const roomConfig: RoomConfig = new RoomConfig(
      'p0',
      1,
      jest.fn(),
      10,
      '',
      GameMode.AVALON,
      false,
      readyPrompt,
    );
    const gameConfig: GameConfig = new GameConfig(
      roomConfig,
      false,
      false,
      RoomCreationType.CUSTOM_ROOM,
      jest.fn(),
    );

    game = new Game(gameConfig);

    // Seat the first 5 players (minimum to start).
    for (let i = 0; i < 5; i++) {
      game.playerJoinRoom(testSockets[i], '');
      game.playerSitDown(testSockets[i]);
    }
  });

  function latestPrompt(socketIndex: number) {
    const calls = testSockets[socketIndex].emit.mock.calls.filter(
      (c: any[]) => c[0] === 'ready-prompt-to-client',
    );
    return calls[calls.length - 1][1];
  }

  function reply(socketIndex: number, promptId: number, accept: boolean) {
    readyPrompt.clientReply(testSockets[socketIndex].request.user.username, {
      promptId,
      accept,
    });
  }

  it('does not permanently block future game starts after a mid-ready-check disconnect', () => {
    // Host clicks "Start Game": fires a ready-check to the 5 seated players (p0-p4).
    game.hostTryStartGame([], GameMode.AVALON, timeouts, false);

    // p4 disconnects (closes tab / network drop) WHILE the ready-check is
    // still pending, i.e. while lockJoin === true. This is the scenario:
    // the player never gets a chance to answer because they're gone, not
    // because they refused.
    game.playerLeaveRoom(testSockets[4]);

    // The 4 players who are still actually present and willing all accept.
    const round1PromptId = latestPrompt(0).promptId;
    reply(0, round1PromptId, true);
    reply(1, round1PromptId, true);
    reply(2, round1PromptId, true);
    reply(3, round1PromptId, true);
    // p4 never replies -- they left the room entirely.

    // Let the ready-check timeout elapse (10s window + server grace
    // period, see readyPrompt.ts). p4 is recorded as "not ready" and the
    // room reports the attempt failed, same as it would for any genuine
    // reject.
    jest.advanceTimersByTime(15_000);
    expect(game.gameStarted).not.toBe(true);

    // A genuinely new, present player sits down in the vacated seat.
    game.playerSitDown(testSockets[5]);

    // Host tries to start again. Every player now seated (p0-p3, p5) is
    // real, present, and willing to accept.
    game.hostTryStartGame([], GameMode.AVALON, timeouts, false);

    const round2PromptId = latestPrompt(0).promptId;
    reply(0, round2PromptId, true);
    reply(1, round2PromptId, true);
    reply(2, round2PromptId, true);
    reply(3, round2PromptId, true);
    reply(5, round2PromptId, true);

    jest.advanceTimersByTime(15_000);

    // Every actual seated human accepted -- the game must start.
    expect(game.gameStarted).toBe(true);
  });
});
