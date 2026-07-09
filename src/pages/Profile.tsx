import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

export default function Profile() {
  const { user, profile, userRole, signOut } = useAuth();
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      if (!user) return;
      if (profile) {
        setFullName(profile.full_name || "");
        setPhone(profile.phone || "");
        return;
      }
      try {
        const data = await api.getProfile(user.id);
        if (data) {
          setFullName(data.full_name || "");
          setPhone(data.phone || "");
        }
      } catch {
        // ignore load failure
      }
    })();
  }, [user, profile]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    try {
      await api.updateMyProfile({ full_name: fullName, phone });
      toast({ title: "Profil mis à jour" });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Erreur", description: message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={(userRole as any) || "user"} />
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <h1 className="text-3xl font-bold">Mon profil</h1>

        <Card>
          <CardHeader>
            <CardTitle>Informations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Email</Label>
              <Input value={user?.email || ""} disabled />
            </div>
            <div>
              <Label>Rôle</Label>
              <div className="mt-1"><Badge>{userRole}</Badge></div>
            </div>
            <div>
              <Label>Nom complet</Label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div>
              <Label>Téléphone</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+33 6 12 34 56 78" />
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={saving}>{saving ? "Sauvegarde…" : "Enregistrer"}</Button>
              <Button variant="outline" onClick={signOut}>Se déconnecter</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
