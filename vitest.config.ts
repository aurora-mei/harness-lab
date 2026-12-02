import { defineConfig } from 'vitest/config'

// Windows: chuẩn hóa chữ cái ổ đĩa để coverage không tách mỗi file thành hai (d:\ và D:\).
const root = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase())

export default defineConfig({
  root,
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      exclude: ['src/server.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 80,
        statements: 90,
      },
    },
  },
})
