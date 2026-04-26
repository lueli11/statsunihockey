// CommonJS wrapper to allow importing the TypeScript sync module from plain Node.js scripts
// This file re-exports the default exports from the TypeScript source.
// Register ts-node to allow requiring TypeScript files at runtime
try {
	require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
} catch (e) {
	console.error('Failed to register ts-node. Ensure ts-node is installed.');
	throw e;
}

// Export the runFullSync function explicitly for the CommonJS wrapper
const syncModule = require('./sync.ts');
module.exports = { runFullSync: syncModule.runFullSync };
