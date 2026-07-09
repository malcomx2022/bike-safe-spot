import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

export default function Profile() {
  const { user, userRole, signOut } = useAuth();
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      if (!user) return;
      const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
      if (data) {
        setFullName((data as any).full_name || "");
        setPhone((data as any).phone || "");
      }
    })();
  }, [user]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ full_name: fullName, phone } as any)
      .eq("id", user.id);
    setSaving(false);
    if (error) toast({ variant: "destructive", title: "Erreur", description: error.message });
    else toast({ title: "Profil mis à jour" });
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
