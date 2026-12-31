// Loaded before the SDK: no connection leaves this computer, whatever the code under test does.
import net from 'node:net';

const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const to = [args[0]].flat()[0];
  if (to?.host !== '127.0.0.1') throw new Error('outside');
  return real.apply(this, args);
};
