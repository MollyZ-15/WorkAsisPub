// The SDK may use the explicitly configured model's HTTPS client, but cannot
// start a local server (including named pipes). This is loaded before DSH.
require('node:net').Server.prototype.listen = function () {
  throw new Error('WorkAsis desktop SDK does not permit network listeners');
};
