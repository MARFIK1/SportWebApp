// Class names in tests are the names from the CSS module.
module.exports = new Proxy({}, { get: (_, name) => name === "__esModule" ? false : String(name) });
