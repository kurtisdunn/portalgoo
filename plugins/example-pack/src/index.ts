/**
 * example-pack: a small plugin to copy from (docs/plugins.md). It ships with Portalgoo and does nothing until
 * `plugins: [example-pack]` is in portalgoo.yaml; then it adds a banner widget and the Harbour theme.
 */
import { definePlugin } from '@portalgoo/core/plugin'
import { z } from 'zod'
import { Banner } from './banner'

export default definePlugin({
  id: 'example-pack',
  name: 'Example pack',
  version: '0.1.0',
  description: 'A banner widget and the Harbour theme, to copy from',
  widgets: {
    banner: {
      component: Banner,
      options: z.looseObject({
        text: z.string().min(1).max(200),
        link: z.string().url('Use a full address, like https://wiki.example.home').optional(),
      }),
      label: 'A line of text above the tiles',
    },
  },
  assets: './assets',
  themes: [{ id: 'harbour', name: 'Harbour', css: './themes/harbour.css' }],
})
