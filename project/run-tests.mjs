#!/usr/bin/env node
// Test Runner for Update System Tests

import { execSync } from 'node:child_process';

function runTests() {
    console.log('=== Odigo Update System Test Suite ===\n');

    try {
        execSync('node --test tests/update-system.test.mjs', {
            stdio: 'inherit',
            cwd: new URL(".", import.meta.url)
        });
        console.log('\n✅ All tests passed!');
    } catch (error) {
        console.error('\n❌ Tests failed!');
        process.exit(1);
    }
}

runTests();