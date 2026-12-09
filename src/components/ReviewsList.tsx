import { Review } from '@/hooks/useReviews';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Star, Trash2, Edit } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import ReportContentButton from '@/components/ReportContentButton';

interface ReviewsListProps {
  reviews: Review[];
  onEdit?: (review: Review) => void;
  onDelete?: (reviewId: string) => void;
  /** Lot AL (DSA) : propose « Signaler cet avis » sur les avis des autres. */
  reportable?: boolean;
}

export default function ReviewsList({ reviews, onEdit, onDelete, reportable = false }: ReviewsListProps) {
  if (reviews.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <p>Aucun avis pour le moment</p>
        <p className="text-sm mt-2">Soyez le premier à laisser un avis !</p>
      </div>
    );
  }

  const renderStars = (rating: number) => {
    return (
      <div className="flex gap-0.5" role="img" aria-label={`Note : ${rating} sur 5`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            aria-hidden="true"
            className={cn(
              "w-4 h-4",
              star <= rating ? "fill-yellow-400 text-yellow-400" : "text-gray-300"
            )}
          />
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {reviews.map((review) => (
        <Card key={review.id}>
          <CardContent className="pt-6">
            <div className="flex justify-between items-start mb-3">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-1">
                  <p className="font-semibold">{review.cyclist_name}</p>
                  {renderStars(review.rating)}
                </div>
                <p className="text-xs text-muted-foreground">
                  {format(new Date(review.created_at), 'dd MMMM yyyy', { locale: fr })}
                </p>
              </div>
              {review.is_mine && (
                <div className="flex gap-2">
                  {onEdit && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(review)}
                      aria-label="Modifier mon avis"
                    >
                      <Edit className="w-4 h-4" />
                    </Button>
                  )}
                  {onDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDelete(review.id)}
                      aria-label="Supprimer mon avis"
                    >
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  )}
                </div>
              )}
            </div>
            {review.comment && (
              <p className="text-sm text-muted-foreground mt-2">{review.comment}</p>
            )}
            {reportable && !review.is_mine && (
              <div className="mt-2">
                <ReportContentButton targetType="review" targetId={review.id} label="Signaler cet avis" />
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
