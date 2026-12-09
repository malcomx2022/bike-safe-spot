import { useConfig } from '@/hooks/useConfig';

/**
 * Lot AK (D7) : médiateur de la consommation que le cycliste peut saisir gratuitement après une
 * réclamation écrite restée sans solution (Code de la consommation L612-1, L616-1). Rien n'est
 * affiché tant que l'admin ne l'a pas renseigné dans les réglages (nom et site).
 */
export default function MediatorNotice({ className }: { className?: string }) {
  const config = useConfig();
  if (!config?.mediator_name || !config.mediator_url) return null;
  return (
    <p className={className ?? 'text-sm text-muted-foreground'}>
      Litige non résolu avec nous ? Vous pouvez saisir gratuitement le médiateur de la consommation,
      dans un délai d&apos;un an après votre réclamation écrite (un litige déclaré ici en tient lieu) :{' '}
      <a href={config.mediator_url} target="_blank" rel="noopener noreferrer" className="underline">
        {config.mediator_name}
      </a>
      {config.mediator_address ? `, ${config.mediator_address}` : ''}.
    </p>
  );
}
