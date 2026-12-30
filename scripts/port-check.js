'use strict';
/* 攜帶版啟動用：檢查本機 port 是否已被占用。
   用法：node scripts/port-check.js <port>
   exit code 0 = port 有程式在聽；1 = port 空著。 */
const net = require('net');

const port = Number(process.argv[2]);
if (!port) process.exit(2);

const socket = net.connect({ host: '127.0.0.1', port });
socket.setTimeout(800);
socket.on('connect', () => { socket.destroy(); process.exit(0); });
socket.on('timeout', () => { socket.destroy(); process.exit(1); });
socket.on('error', () => process.exit(1));
