const http = require('http');
const { Server } = require('socket.io');
const app = require('./app');
const { port } = require('./config/env');
const { registerSocketHandlers } = require('./websocket/handlers/socketHandlers');
const deliveryService = require('./services/delivery/deliveryService');
const { createCustomerEmit } = require('./utils/customerEvents');

const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: '*' },
});

app.set('io', io);
registerSocketHandlers(io);

function createEmit() {
  return createCustomerEmit(io);
}

let expireFailures = 0;
let expireTimer = null;

async function runExpirePass() {
  try {
    await deliveryService.expireUnassignedOrders(createEmit());
    expireFailures = 0;
  } catch (err) {
    expireFailures += 1;
    console.error('Failed to expire unassigned orders:', err.message);
  } finally {
    // Back off when DB is down so auth/login is not starved of pool connections.
    const delayMs = Math.min(60000, 5000 * Math.max(1, 2 ** Math.min(expireFailures, 3)));
    expireTimer = setTimeout(runExpirePass, delayMs);
  }
}

expireTimer = setTimeout(runExpirePass, 5000);

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

server.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
  console.log(`API: http://localhost:${port}/api/v1/health`);

  const inventoryService = require('./services/admin/inventoryService');
  const salesService = require('./services/admin/salesService');
  inventoryService.ensureInventorySchema().catch((err) => {
    console.error('Inventory schema setup failed:', err.message);
  });
  salesService.ensureReportExtrasSchema().catch((err) => {
    console.error('Reports schema setup failed:', err.message);
  });
  const catalogService = require('./services/delivery/catalogService');
  catalogService.ensureTagsColumn().catch((err) => {
    console.error('Product tags schema setup failed:', err.message);
  });
  const opsAccountsService = require('./services/admin/opsAccountsService');
  opsAccountsService.ensureOpsStaffAccounts().catch((err) => {
    console.error('Ops staff accounts setup failed:', err.message);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Stop the other backend process and restart.`);
    process.exit(1);
  }
  throw err;
});

module.exports = { io, createCustomerEmit };
