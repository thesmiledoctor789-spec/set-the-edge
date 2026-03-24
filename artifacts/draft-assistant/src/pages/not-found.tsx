import { Link } from "wouter";
import { AlertCircle } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background">
      <div className="glass-panel p-8 rounded-2xl max-w-md text-center border-primary/20">
        <div className="bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6">
          <AlertCircle className="h-8 w-8 text-primary" />
        </div>
        <h1 className="text-3xl font-display font-bold text-foreground mb-3">404 - Page Not Found</h1>
        <p className="text-muted-foreground mb-8">
          The analytics page or overlay you are looking for does not exist or has been moved.
        </p>
        <Link 
          href="/" 
          className="inline-flex items-center justify-center px-6 py-3 rounded-xl font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shadow-lg shadow-primary/25"
        >
          Return to Draft Assistant
        </Link>
      </div>
    </div>
  );
}
