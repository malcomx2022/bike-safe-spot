import { useState } from "react";
import Navigation from "@/components/Navigation";
import HeroSection from "@/components/HeroSection";
import MapSection from "@/components/MapSection";

const Index = () => {
  const [userType, setUserType] = useState<'user' | 'owner' | 'admin'>('user');

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userType} onUserTypeChange={setUserType} />
      <HeroSection userType={userType} />
      <MapSection userType={userType} />
    </div>
  );
};

export default Index;
