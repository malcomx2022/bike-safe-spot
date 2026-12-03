import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ReviewFormProps {
  onSubmit: (rating: number, comment: string) => Promise<void>;
  initialRating?: number;
  initialComment?: string;
  submitLabel?: string;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Très décevant',
  2: 'Décevant',
  3: 'Correct',
  4: 'Bien',
  5: 'Excellent',
};

export default function ReviewForm({ 
  onSubmit, 
  initialRating = 0, 
  initialComment = '', 
  submitLabel = 'Publier l\'avis' 
}: ReviewFormProps) {
  const [rating, setRating] = useState(initialRating);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [comment, setComment] = useState(initialComment);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating === 0) return;

    setSubmitting(true);
    try {
      await onSubmit(rating, comment);
      if (!initialRating) {
        setRating(0);
        setComment('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  /** Flèches, Début et Fin déplacent la note et le focus, comme un groupe de boutons radio. */
  const onStarKey = (e: React.KeyboardEvent<HTMLButtonElement>, star: number) => {
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowUp' ? Math.min(5, star + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? Math.max(1, star - 1)
      : e.key === 'Home' ? 1
      : e.key === 'End' ? 5
      : null;
    if (next === null) return;
    e.preventDefault();
    setRating(next);
    const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons?.[next - 1]?.focus();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label id="review-rating-label">Note *</Label>
        <div className="flex gap-2" role="radiogroup" aria-labelledby="review-rating-label" aria-required="true">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={rating === star}
              aria-label={`${star} étoile${star > 1 ? 's' : ''} sur 5 — ${RATING_LABELS[star]}`}
              // Une seule étoile dans l'ordre de tabulation, les flèches font le reste (motif « radio »).
              tabIndex={star === (rating || 1) ? 0 : -1}
              onClick={() => setRating(star)}
              onKeyDown={(e) => onStarKey(e, star)}
              onMouseEnter={() => setHoveredRating(star)}
              onMouseLeave={() => setHoveredRating(0)}
              className="rounded-sm transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Star
                aria-hidden="true"
                className={cn(
                  "w-8 h-8 transition-colors",
                  (hoveredRating || rating) >= star
                    ? "fill-yellow-400 text-yellow-400"
                    : "text-gray-300"
                )}
              />
            </button>
          ))}
        </div>
        {rating > 0 && (
          <p className="text-sm text-muted-foreground">{RATING_LABELS[rating]}</p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="comment">Commentaire (optionnel)</Label>
        <Textarea
          id="comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Partagez votre expérience..."
          rows={4}
          maxLength={1000}
        />
        <p className="text-xs text-muted-foreground text-right">
          {comment.length}/1000
        </p>
      </div>

      <Button
        type="submit"
        disabled={rating === 0 || submitting}
        className="w-full"
      >
        {submitting ? "Publication..." : submitLabel}
      </Button>
    </form>
  );
}
