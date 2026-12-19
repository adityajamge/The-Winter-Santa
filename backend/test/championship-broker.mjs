// Local-only adapter. The authorization callback resolves the same event access as the HTTP Lambda.
export function createLocalChampionshipBroker(authorize) {
  const subscribers = new Set();

  async function subscribe(request, response, eventId) {
    const authorization = String(request.headers.authorization ?? '');
    const channel = await authorize(authorization, eventId);
    if (!channel) {
      response.writeHead(403, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'Championship subscription unavailable.' }));
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    response.write(': connected\n\n');
    const subscriber = { authorization, eventId, channel, response };
    subscribers.add(subscriber);
    const keepAlive = setInterval(() => response.write(': keepalive\n\n'), 15_000);
    response.on('close', () => {
      clearInterval(keepAlive);
      subscribers.delete(subscriber);
    });
  }

  async function publish(event) {
    await Promise.allSettled(
      [...subscribers]
        .filter((subscriber) => subscriber.channel === event.channel)
        .map(async (subscriber) => {
          // Recheck membership whenever a new event is sent, including after withdrawal.
          if ((await authorize(subscriber.authorization, subscriber.eventId)) !== event.channel) {
            subscriber.response.end();
            return;
          }
          if (!subscriber.response.destroyed && !subscriber.response.writableEnded)
            subscriber.response.write(`data: ${JSON.stringify(event)}\n\n`);
        }),
    );
  }

  function close() {
    for (const subscriber of subscribers) subscriber.response.end();
  }
  return { subscribe, publish, close };
}
