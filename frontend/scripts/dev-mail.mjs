/**
 * A mail server for development: takes every message on this computer and sends none of them.
 * `pnpm dev:mail`, then in the admin portal's Email page: host 127.0.0.1, port 5025, no security.
 * Read what arrived at http://127.0.0.1:5026.
 */
import http from 'node:http';
import net from 'node:net';

const messages = [];

net
  .createServer((socket) => {
    socket.setEncoding('utf8');
    const say = (line) => socket.write(`${line}\r\n`);
    let buffer = '';
    let data = null;
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === '.') {
            messages.unshift({ at: new Date(), raw: data.join('\r\n') });
            messages.length = Math.min(messages.length, 50);
            data = null;
            say('250 Kept');
          } else data.push(line.startsWith('..') ? line.slice(1) : line);
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'DATA') {
          data = [];
          say('354 Go on');
        } else if (verb === 'QUIT') {
          say('221 Bye');
          socket.end();
        } else say('250 OK');
      }
    });
    say('220 dev-mail');
  })
  .listen(5025, '127.0.0.1');

const escape = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The plain-text part, decoded. */
function readable(raw) {
  const part =
    raw
      .split(/\r\n--[^\r\n]+/)
      .find((piece) => /content-type: text\/plain/i.test(piece.split('\r\n\r\n')[0])) ?? raw;
  const [headers, ...body] = part.split('\r\n\r\n');
  const text = body.join('\r\n\r\n');
  if (/transfer-encoding: base64/i.test(headers))
    return Buffer.from(text, 'base64').toString('utf8');
  if (!/transfer-encoding: quoted-printable/i.test(headers)) return text;
  const bytes = text
    .replace(/=\r\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}

const header = (raw, name) =>
  new RegExp(`^${name}: (.*)$`, 'im').exec(raw.split('\r\n\r\n')[0])?.[1] ?? '';

http
  .createServer((_, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(
      `<!doctype html><title>Caught mail</title><body style="font:15px system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem">
<h1>Caught mail</h1><p>Nothing here was sent to anybody. Refresh for new messages.</p>${messages
        .map(({ at, raw }) => {
          const text = escape(readable(raw)).replace(/https?:\/\/[^\s<]+/g, '<a href="$&">$&</a>');
          return `<hr><h2>${escape(header(raw, 'subject'))}</h2><p>To ${escape(header(raw, 'to'))}, ${at.toLocaleTimeString()}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:inherit">${text}</pre>`;
        })
        .join('')}`,
    );
  })
  .listen(5026, '127.0.0.1');

console.log('dev-mail: SMTP on 127.0.0.1:5025, read it at http://127.0.0.1:5026');
