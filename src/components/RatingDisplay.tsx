import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RatingDisplayProps {
  rating: number;
  totalReviews?: number;
  size?: 'sm' | 'md' | 'lg';
  showNumber?: boolean;
}

export default function RatingDisplay({ 
  rating, 
  totalReviews, 
  size = 'md',
  showNumber = true 
}: RatingDisplayProps) {
  const sizeClasses = {
    sm: 'w-3 h-3',
    md: 'w-4 h-4',
    lg: 'w-5 h-5',
  };

  const textSizeClasses = {
    sm: 'text-sm',
    md: 'text-base',
    lg: 'text-lg',
  };

  if (rating === 0) {
    return (
      <div className="flex items-center gap-1 text-muted-foreground">
        <Star aria-hidden="true" className={cn(sizeClasses[size], "text-gray-300")} />
        <span className={textSizeClasses[size]}>Pas encore d'avis</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-1">
        <Star aria-hidden="true" className={cn(sizeClasses[size], "fill-yellow-400 text-yellow-400")} />
        <span className="sr-only">Note moyenne :</span>
        {showNumber && (
          <span className={cn("font-semibold", textSizeClasses[size])}>
            {rating.toFixed(1)}
            <span className="sr-only"> sur 5</span>
          </span>
        )}
      </div>
      {totalReviews !== undefined && (
        <span className={cn("text-muted-foreground", textSizeClasses[size])}>
          ({totalReviews} {totalReviews > 1 ? 'avis' : 'avis'})
        </span>
      )}
    </div>
  );
}
