import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Finance Hub',
    short_name: 'Finance Hub',
    description: 'Personal finance hub',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#121110',
    theme_color: '#121110',
    icons: [
      { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  }
}
