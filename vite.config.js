import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径，构建产物可以直接双击或丢到任意静态托管
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    // [mobile-prep] 覆盖安卓 WebView 与 Safari 的语法目标。
    target: ['chrome80', 'safari14'],
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // three 单独拆一个 chunk：体积大、变化少，方便浏览器缓存
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          return undefined;
        },
      },
    },
  },
});
