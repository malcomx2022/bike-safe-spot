import type { Config } from "tailwindcss";

// Piles de repli : elles servent pendant le `font-display: swap` et si le .woff2
// ne se charge pas. Les métriques sont proches, la bascule ne fait pas sauter la
// mise en page.
const SANS_FALLBACK = [
	"ui-sans-serif",
	"system-ui",
	"-apple-system",
	"Segoe UI",
	"Roboto",
	"Helvetica Neue",
	"Arial",
	"sans-serif",
];

const MONO_FALLBACK = [
	"ui-monospace",
	"SFMono-Regular",
	"Menlo",
	"Consolas",
	"Liberation Mono",
	"monospace",
];

export default {
	darkMode: ["class"],
	content: [
		"./pages/**/*.{ts,tsx}",
		"./components/**/*.{ts,tsx}",
		"./app/**/*.{ts,tsx}",
		"./src/**/*.{ts,tsx}",
	],
	prefix: "",
	theme: {
		container: {
			center: true,
			// Gouttière 24px et largeur maximale 1200px : la grille 12 colonnes de la DA.
			padding: '1.5rem',
			screens: {
				'2xl': '1200px'
			}
		},
		extend: {
			fontFamily: {
				// Trois rôles, pas un de plus. `display` pour les titres, `sans` pour
				// l'interface et le corps, `mono` pour tout ce qui se lit chiffre par
				// chiffre — codes PIN, montants, numéros de réservation.
				display: ['"Archivo Expanded"', ...SANS_FALLBACK],
				sans: ['"Instrument Sans"', ...SANS_FALLBACK],
				mono: ['"JetBrains Mono"', ...MONO_FALLBACK],
			},
			fontSize: {
				// L'interlignage et l'approche font partie de l'échelle : un titre
				// display sans `letter-spacing: -0.02em` n'est pas la DA.
				xs: ['0.75rem', { lineHeight: '1rem' }],
				sm: ['0.875rem', { lineHeight: '1.25rem' }],
				base: ['1rem', { lineHeight: '1.5rem' }],
				lg: ['1.125rem', { lineHeight: '1.75rem' }],
				xl: ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em' }],
				'2xl': ['1.5rem', { lineHeight: '2rem', letterSpacing: '-0.02em' }],
				'3xl': ['1.875rem', { lineHeight: '2.25rem', letterSpacing: '-0.02em' }],
				'4xl': ['2.25rem', { lineHeight: '2.5rem', letterSpacing: '-0.02em' }],
				'5xl': ['3rem', { lineHeight: '1.1', letterSpacing: '-0.02em' }],
				'6xl': ['3.75rem', { lineHeight: '1.05', letterSpacing: '-0.02em' }],
			},
			spacing: {
				// Multiples de la gouttière de 24px, pour que les blocs se calent sur
				// la grille au lieu de flotter à 30 ou 34px.
				gouttiere: '1.5rem',
				'2gouttieres': '3rem',
			},
			colors: {
				border: 'hsl(var(--border))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				primary: {
					DEFAULT: 'hsl(var(--primary))',
					foreground: 'hsl(var(--primary-foreground))'
				},
				secondary: {
					DEFAULT: 'hsl(var(--secondary))',
					foreground: 'hsl(var(--secondary-foreground))'
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))'
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))'
				},
				accent: {
					DEFAULT: 'hsl(var(--accent))',
					foreground: 'hsl(var(--accent-foreground))'
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))'
				},
				card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))'
				},
				// Palette de la DA, nommée par son rôle. C'est ce que les lots C2→C8
				// doivent utiliser ; `bike.*` juste en dessous n'est plus qu'un vestige.
				'nuit-atelier': 'hsl(var(--nuit-atelier))',
				'vert-conciergerie': 'hsl(var(--vert-conciergerie))',
				'ocre-facade': {
					DEFAULT: 'hsl(var(--ocre-facade))',
					encre: 'hsl(var(--ocre-facade-encre))'
				},
				'brique-velo': 'hsl(var(--brique-velo))',
				'haute-visibilite': 'hsl(var(--haute-visibilite))',
				// Teintes de statut. Une pastille s'écrit `bg-statut-x/10 text-statut-x
				// border-statut-x/20` : la même variable sert de fond teinté et de texte,
				// donc chaque valeur est choisie lisible en texte sur le fond.
				statut: {
					attente: 'hsl(var(--statut-attente))',
					succes: 'hsl(var(--statut-succes))',
					info: 'hsl(var(--statut-info))',
					alerte: 'hsl(var(--statut-alerte))'
				},
				bitume: 'hsl(var(--bitume))',
				trottoir: 'hsl(var(--trottoir))',
				craie: 'hsl(var(--craie))',
				filet: 'hsl(var(--filet))',
				// Vestige de l'ancienne charte : les noms restent le temps que les lots
				// C3→C8 migrent les 164 occurrences réparties dans 36 fichiers, mais les
				// valeurs pointent déjà sur la nouvelle palette (voir src/index.css).
				bike: {
					green: 'hsl(var(--bike-green))',
					'green-light': 'hsl(var(--bike-green-light))',
					blue: 'hsl(var(--bike-blue))',
					'blue-dark': 'hsl(var(--bike-blue-dark))',
					orange: 'hsl(var(--security-orange))'
				},
				sidebar: {
					DEFAULT: 'hsl(var(--sidebar-background))',
					foreground: 'hsl(var(--sidebar-foreground))',
					primary: 'hsl(var(--sidebar-primary))',
					'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
					accent: 'hsl(var(--sidebar-accent))',
					'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
					border: 'hsl(var(--sidebar-border))',
					ring: 'hsl(var(--sidebar-ring))'
				}
			},
			borderRadius: {
				// Valeurs explicites plutôt que dérivées de --radius : la DA fixe 10px
				// pour les cartes (rounded-lg) et 6px pour les champs (rounded-md), et
				// l'arithmétique `calc(var(--radius) - 2px)` ne peut pas donner les deux.
				lg: '10px',
				md: '6px',
				sm: '4px'
			},
			boxShadow: {
				// « Ombres quasi nulles » : la hiérarchie passe par les filets 1px et les
				// aplats. Ces deux valeurs existent surtout pour que `shadow-card` et
				// `shadow-elevated`, déjà écrits dans le JSX, cessent d'être des classes
				// mortes qui ne produisaient aucun style.
				card: '0 1px 2px hsl(var(--bitume) / 0.04)',
				elevated: '0 2px 8px hsl(var(--bitume) / 0.06)'
			},
			keyframes: {
				'accordion-down': {
					from: {
						height: '0'
					},
					to: {
						height: 'var(--radix-accordion-content-height)'
					}
				},
				'accordion-up': {
					from: {
						height: 'var(--radix-accordion-content-height)'
					},
					to: {
						height: '0'
					}
				}
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out'
			}
		}
	},
	plugins: [require("tailwindcss-animate")],
} satisfies Config;
