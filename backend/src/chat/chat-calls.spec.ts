import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

/** The gateway with in-memory users; `blocked` holds "blocker>blocked" pairs and every pair shares a chat room. */
function setup(blocked: string[] = [], rooms = true) {
  const users: any = {
    asha: { name: 'Asha', gender: 'woman' },
    ravi: { name: 'Ravi', gender: 'man', subscriptionExpiresAt: new Date(Date.now() + 86_400_000) },
    mallory: { name: 'Mallory', gender: 'woman' },
  };
  const usersService: any = {
    findById: async (id: string) => users[id] ?? Promise.reject(new Error('not found')),
    isBlockedByUser: async (a: string, b: string) => blocked.includes(`${a}>${b}`),
  };
  const chatService = Object.create(ChatService.prototype);
  chatService.usersService = usersService;
  chatService.rooms = { get: async (id: string) => (rooms ? { _id: id, isBlocked: false } : null) };

  const sent: { to: string; event: string; data: any }[] = [];
  const notifications: any = { notifyIncomingCall() {}, notifyMissedCall() {} };
  const gateway = new ChatGateway(chatService, notifications, {} as any, usersService);
  gateway.server = {
    emit() {},
    to: (to: string) => ({ emit: (event: string, data: any) => sent.push({ to, event, data }) }),
  } as any;

  const connect = (userId?: string, claimed = userId) => {
    const client: any = {
      id: `socket-${userId}-${claimed}`,
      data: { userId },
      join() {},
      emit: (event: string, data: any) => sent.push({ to: client.id, event, data }),
    };
    gateway.handleRegister(client, { userId: claimed! });
    return client;
  };
  const ring = (client: any, from: string, to: string) =>
    gateway.handleCallUser(client, { from, to, offer: {}, type: 'video', callerName: 'Fake name' });
  const events = (event: string) => sent.filter((s) => s.event === event);
  return { gateway, connect, ring, events, sent };
}

test('a call rings with the stored name, and candidates sent during the checks arrive after it', async () => {
  const { gateway, connect, ring, events, sent } = setup();
  const asha = connect('asha');
  connect('ravi');
  await Promise.all([ring(asha, 'asha', 'ravi'), gateway.handleIceCandidate(asha, { to: 'ravi', candidate: 'c1' })]);
  assert.equal(events('incoming-call')[0].data.callerName, 'Asha');
  assert.deepEqual(sent.map((s) => s.event), ['incoming-call', 'ice-candidate']);
});

for (const block of ['asha>ravi', 'ravi>asha']) {
  test(`no ringing and no candidates when blocked (${block})`, async () => {
    const { gateway, connect, ring, events } = setup([block]);
    const asha = connect('asha');
    connect('ravi');
    await Promise.all([ring(asha, 'asha', 'ravi'), gateway.handleIceCandidate(asha, { to: 'ravi', candidate: 'c1' })]);
    assert.equal(events('incoming-call').length, 0);
    assert.equal(events('ice-candidate').length, 0);
    assert.deepEqual(events('call-unavailable')[0].data, { to: 'ravi' });
  });
}

test('no call without a shared conversation', async () => {
  const { connect, ring, events } = setup([], false);
  const asha = connect('asha');
  connect('ravi');
  await ring(asha, 'asha', 'ravi');
  assert.equal(events('incoming-call').length, 0);
});

test("registering under someone else's id (or signed out) does not take their calls", async () => {
  const { connect, ring, events } = setup();
  const asha = connect('asha');
  const ravi = connect('ravi');
  connect('mallory', 'ravi');
  connect(undefined, 'ravi');
  await ring(asha, 'asha', 'ravi');
  assert.equal(events('incoming-call')[0].to, ravi.id);
});

test('outsiders cannot answer, end or feed a call, and only the person rung can answer', async () => {
  const { gateway, connect, ring, events } = setup();
  const asha = connect('asha');
  const ravi = connect('ravi');
  const mallory = connect('mallory');
  await ring(asha, 'asha', 'ravi');
  gateway.handleCallAccepted(mallory, { to: 'asha', answer: {} });
  gateway.handleCallAccepted(asha, { to: 'ravi', answer: {} });
  gateway.handleEndCall(mallory, { to: 'asha' });
  await gateway.handleIceCandidate(mallory, { to: 'asha', candidate: 'x' });
  assert.equal(events('call-answered').length + events('call-ended').length + events('ice-candidate').length, 0);
  gateway.handleCallAccepted(ravi, { to: 'asha', answer: {} });
  gateway.handleEndCall(asha, { to: 'ravi' });
  assert.equal(events('call-answered')[0].data.from, 'ravi');
  assert.equal(events('call-ended')[0].data.from, 'asha');
});
