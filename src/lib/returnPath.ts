/**
 * Page d'où l'on a été renvoyé vers la connexion (`state.from`, ex. un QR scanné qui ouvre
 * `/controle#qr=…`) : chemin interne seulement — jamais d'URL absolue ni `//hôte` (redirection
 * ouverte). À défaut, l'accueil.
 */
export const returnPath = (state: unknown): string => {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/\\')
    ? from
    : '/';
};
