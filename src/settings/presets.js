// One-click looks. Each preset only touches appearance-related keys, so channel,
// position, roles and filters stay as the user set them.

export const PRESETS = [
  {
    id: 'nocturne',
    name: 'Nocturne',
    description: 'Samt, Crimson und Violett',
    values: {
      'layout.mode': 'bubble',
      'appearance.backgroundColor': '#120b1a',
      'appearance.backgroundOpacity': 0.88,
      'appearance.borderColor': '#d62846',
      'appearance.borderOpacity': 0.55,
      'appearance.borderWidth': 1,
      'appearance.borderRadius': 16,
      'appearance.textColor': '#e2dce8',
      'appearance.textShadow': 'soft',
      'appearance.showTail': true,
    },
  },
  {
    id: 'classic',
    name: 'Klassisch',
    description: 'Dunkle Blasen mit feinem Rand',
    values: {
      'layout.mode': 'bubble',
      'appearance.backgroundColor': '#18181b',
      'appearance.backgroundOpacity': 0.8,
      'appearance.borderColor': '#ffffff',
      'appearance.borderOpacity': 0.12,
      'appearance.borderWidth': 1,
      'appearance.borderRadius': 14,
      'appearance.textColor': '#ffffff',
      'appearance.textShadow': 'soft',
      'appearance.showTail': true,
    },
  },
  {
    id: 'glass',
    name: 'Glas',
    description: 'Durchscheinend, das Spiel bleibt sichtbar',
    values: {
      'layout.mode': 'bubble',
      'appearance.backgroundColor': '#10122a',
      'appearance.backgroundOpacity': 0.42,
      'appearance.borderColor': '#ffffff',
      'appearance.borderOpacity': 0.3,
      'appearance.borderWidth': 1,
      'appearance.borderRadius': 20,
      'appearance.textColor': '#ffffff',
      'appearance.textShadow': 'outline',
      'appearance.showTail': true,
    },
  },
  {
    id: 'light',
    name: 'Hell',
    description: 'Weiße Blasen wie im Messenger',
    values: {
      'layout.mode': 'bubble',
      'appearance.backgroundColor': '#ffffff',
      'appearance.backgroundOpacity': 0.94,
      'appearance.borderColor': '#000000',
      'appearance.borderOpacity': 0.08,
      'appearance.borderWidth': 1,
      'appearance.borderRadius': 18,
      'appearance.textColor': '#1d1b26',
      'appearance.textShadow': 'none',
      'appearance.showTail': true,
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    description: 'Kräftiger Rand, eckige Form',
    values: {
      'layout.mode': 'bubble',
      'appearance.backgroundColor': '#120327',
      'appearance.backgroundOpacity': 0.88,
      'appearance.borderColor': '#ff3fd8',
      'appearance.borderOpacity': 1,
      'appearance.borderWidth': 2,
      'appearance.borderRadius': 4,
      'appearance.textColor': '#f6ecff',
      'appearance.textShadow': 'soft',
      'appearance.showTail': false,
    },
  },
  {
    id: 'text',
    name: 'Nur Text',
    description: 'Ohne Hintergrund, mit Kontur',
    values: {
      'layout.mode': 'list',
      'appearance.backgroundOpacity': 0,
      'appearance.borderOpacity': 0,
      'appearance.borderWidth': 0,
      'appearance.textColor': '#ffffff',
      'appearance.textShadow': 'outline',
      'appearance.showTail': false,
    },
  },
];

/** True when all values of the preset match the given settings. */
export function presetMatches(preset, settings, getPath) {
  return Object.entries(preset.values).every(([path, value]) => getPath(settings, path) === value);
}
