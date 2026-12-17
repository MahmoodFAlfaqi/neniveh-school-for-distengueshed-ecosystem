import { useQuery, useMutation } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StaffRoleBadge } from "@/components/StaffRoleBadge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Star, ArrowLeft, Edit, CheckCircle, Key } from "lucide-react";
import { useUser } from "@/hooks/use-user";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, ApiError } from "@/lib/queryClient";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { X } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  ResponsiveContainer,
} from "recharts";

type Teacher = {
  id: string;
  name: string;
  photoUrl: string | null;
  description: string | null;
  academicAchievements: string[] | null;
  subjects: string[] | null;
  sections: string[] | null;
  adminNotes: string | null;
  teacherId: string | null;
  claimedByUserId: string | null;
  isClaimed: boolean;
  staffRole?: string | null;
};

type Review = {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  studentId: string;
};

type TeacherWithReviews = {
  teacher: Teacher;
  reviews: Review[];
  averageRating: number;
};

type TeacherFeedback = {
  clarity: number;
  instruction: number;
  communication: number;
  patience: number;
  motivation: number;
  improvement: number;
  notes?: string;
};

type FeedbackStats = {
  averages: {
    clarity: number;
    instruction: number;
    communication: number;
    patience: number;
    motivation: number;
    improvement: number;
  };
  count: number;
};

export default function TeacherDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useUser();
  const { toast } = useToast();

  const [feedback, setFeedback] = useState<TeacherFeedback>({
    clarity: 3,
    instruction: 3,
    communication: 3,
    patience: 3,
    motivation: 3,
    improvement: 3,
    notes: "",
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    description: "",
    academicAchievements: [] as string[],
  });
  const [newAchievement, setNewAchievement] = useState("");

  // Only students rate teachers (the server checks this too)
  const canRate = user?.role === "student";

  const { data, isLoading } = useQuery<TeacherWithReviews>({
    queryKey: ["/api/teachers", id],
    enabled: !!id,
  });

  const { data: feedbackStats } = useQuery<FeedbackStats>({
    queryKey: ["/api/teachers", id, "feedback"],
    enabled: !!id,
  });

  const { data: existingFeedback } = useQuery<TeacherFeedback | null>({
    queryKey: ["/api/teachers", id, "feedback", "my-feedback"],
    enabled: !!id && canRate,
  });

  const submitFeedbackMutation = useMutation({
    mutationFn: async (feedbackData: TeacherFeedback) => {
      // Try to update existing feedback first
      try {
        const result = await apiRequest("PATCH", `/api/teachers/${id}/feedback`, feedbackData);
        return { result, isUpdate: true };
      } catch (error) {
        // If 404, feedback doesn't exist yet, so create it
        if (error instanceof ApiError && error.status === 404) {
          const result = await apiRequest("POST", `/api/teachers/${id}/feedback`, feedbackData);
          return { result, isUpdate: false };
        }
        // Re-throw any other error
        throw error;
      }
    },
    onSuccess: (data: any) => {
      const isUpdate = data?.isUpdate || false;
      toast({
        title: isUpdate ? "Feedback updated" : "Feedback submitted",
        description: isUpdate ? "Your feedback has been updated!" : "Thank you for your feedback!",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/teachers", id, "feedback"] });
      queryClient.invalidateQueries({ queryKey: ["/api/teachers", id, "feedback", "my-feedback"] });
      setFeedbackDialogOpen(false);
      // Reset form
      setFeedback({
        clarity: 3,
        instruction: 3,
        communication: 3,
        patience: 3,
        motivation: 3,
        improvement: 3,
        notes: "",
      });
    },
    onError: (error: Error) => {
      setFeedbackDialogOpen(false);
      // Extract message from error - could be "409: {...}" or "400: {...}" format
      let errorMsg = "Failed to submit feedback";
      let isInfo = false;
      
      try {
        const match = error.message.match(/(\d+):\s*(.+)$/);
        if (match) {
          const status = match[1];
          const jsonStr = match[2];
          const parsed = JSON.parse(jsonStr);
          errorMsg = parsed.message || errorMsg;
          // 409 is conflict (already submitted) - show as info instead of error
          isInfo = status === "409";
        } else {
          errorMsg = error.message;
        }
      } catch {
        errorMsg = error.message || errorMsg;
      }
      
      toast({
        title: isInfo ? "Feedback" : "Error",
        description: errorMsg,
        variant: isInfo ? "default" : "destructive",
      });
    },
  });

  // Load existing feedback into form when dialog opens
  const handleOpenFeedbackDialog = () => {
    if (existingFeedback) {
      setFeedback({
        clarity: existingFeedback.clarity,
        instruction: existingFeedback.instruction,
        communication: existingFeedback.communication,
        patience: existingFeedback.patience,
        motivation: existingFeedback.motivation,
        improvement: existingFeedback.improvement,
        notes: existingFeedback.notes || "",
      });
    }
    setFeedbackDialogOpen(true);
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || user.role === "visitor") {
      toast({
        title: "Login required",
        description: "Please log in to submit feedback",
        variant: "destructive",
      });
      return;
    }
    setIsSubmitting(true);
    try {
      await submitFeedbackMutation.mutateAsync(feedback);
    } finally {
      setIsSubmitting(false);
    }
  };


  // Edit teacher profile mutation
  const editProfileMutation = useMutation({
    mutationFn: async (data: { description?: string; academicAchievements?: string[] }) => {
      return await apiRequest("PATCH", `/api/teachers/${id}/self`, data);
    },
    onSuccess: () => {
      toast({
        title: "Profile updated",
        description: "Your profile has been updated successfully.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/teachers", id] });
      setEditDialogOpen(false);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update profile",
        variant: "destructive",
      });
    },
  });

  // Generate teacher ID mutation (admin only)
  const generateTeacherIdMutation = useMutation({
    mutationFn: async () => {
      return (await apiRequest("POST", `/api/teachers/${id}/generate-id`)).json();
    },
    onSuccess: (result: { teacherId: string }) => {
      toast({
        title: "Teacher ID Generated",
        description: `Teacher ID: ${result.teacherId}`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/teachers", id] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to generate teacher ID",
        variant: "destructive",
      });
    },
  });

  
  // Check if current user owns this profile
  const isProfileOwner = user && data?.teacher && data.teacher.claimedByUserId === user.id;
  
  // Check if admin can generate teacher ID (only if teacher doesn't have one)
  const canGenerateTeacherId = user?.role === "admin" && data?.teacher && !data.teacher.teacherId;

  const handleOpenEditDialog = () => {
    if (data?.teacher) {
      setEditForm({
        description: data.teacher.description || "",
        academicAchievements: data.teacher.academicAchievements || [],
      });
    }
    setEditDialogOpen(true);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await editProfileMutation.mutateAsync(editForm);
  };

  const addAchievement = () => {
    if (newAchievement.trim()) {
      setEditForm({
        ...editForm,
        academicAchievements: [...editForm.academicAchievements, newAchievement.trim()],
      });
      setNewAchievement("");
    }
  };

  const removeAchievement = (index: number) => {
    setEditForm({
      ...editForm,
      academicAchievements: editForm.academicAchievements.filter((_, i) => i !== index),
    });
  };

  if (isLoading) {
    return (
      <div className="container mx-auto p-6 max-w-4xl">
        <div className="animate-pulse space-y-6">
          <div className="h-8 bg-muted rounded w-48" />
          <Card>
            <CardContent className="p-6">
              <div className="flex items-start gap-6">
                <div className="w-24 h-24 rounded-full bg-muted" />
                <div className="flex-1 space-y-4">
                  <div className="h-6 bg-muted rounded w-1/3" />
                  <div className="h-4 bg-muted rounded w-1/2" />
                  <div className="h-4 bg-muted rounded w-full" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="container mx-auto p-6 max-w-4xl">
        <Card>
          <CardContent className="p-12 text-center">
            <h2 className="text-xl font-semibold mb-2" data-testid="text-not-found">Teacher Not Found</h2>
            <p className="text-muted-foreground mb-4">The teacher you're looking for doesn't exist.</p>
            <Link href="/teachers">
              <Button variant="outline" data-testid="button-back-to-teachers">
                <ArrowLeft className="w-4 h-4 mr-2" />
                Back to Teachers
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { teacher, reviews, averageRating } = data;

  return (
    <div className="container mx-auto p-4 sm:p-6 max-w-4xl">
      <Link href="/teachers">
        <Button variant="ghost" className="mb-6" data-testid="button-back">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Teachers
        </Button>
      </Link>

      <Card className="mb-6">
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-6">
            <Avatar className="w-20 h-20 sm:w-24 sm:h-24 shrink-0" data-testid="avatar-teacher">
              <AvatarImage src={teacher.photoUrl || undefined} alt={teacher.name} />
              <AvatarFallback className="text-2xl">
                {teacher.name.split(" ").map(n => n[0]).join("").slice(0, 2)}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0 w-full">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h1 className="text-2xl sm:text-3xl font-bold break-words min-w-0" data-testid="text-teacher-name">{teacher.name}</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <StaffRoleBadge role={teacher.staffRole} />
                  {/* Claim status badge */}
                  {teacher.isClaimed && (
                    <Badge variant="outline" className="text-green-600 border-green-600" data-testid="badge-claimed">
                      <CheckCircle className="w-3 h-3 mr-1" />
                      Verified Teacher
                    </Badge>
                  )}
                  
                  
                  {/* Edit button for profile owner */}
                  {isProfileOwner && (
                    <Button
                      variant="outline"
                      onClick={handleOpenEditDialog}
                      data-testid="button-edit-profile"
                    >
                      <Edit className="w-4 h-4 mr-2" />
                      Edit Profile
                    </Button>
                  )}
                </div>
              </div>
              
              {/* Teacher ID display or generate button */}
              {teacher.teacherId ? (
                <p className="text-sm text-muted-foreground mb-4" data-testid="text-teacher-id">
                  Teacher ID: {teacher.teacherId}
                </p>
              ) : canGenerateTeacherId ? (
                <div className="mb-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => generateTeacherIdMutation.mutate()}
                    disabled={generateTeacherIdMutation.isPending}
                    data-testid="button-generate-teacher-id"
                  >
                    <Key className="w-4 h-4 mr-2" />
                    {generateTeacherIdMutation.isPending ? "Generating..." : "Generate Teacher ID"}
                  </Button>
                  <p className="text-xs text-muted-foreground mt-1">
                    This teacher needs an ID to register and claim their profile
                  </p>
                </div>
              ) : null}

              {teacher.subjects && teacher.subjects.length > 0 && (
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-2">Subjects</h3>
                  <div className="flex flex-wrap gap-2">
                    {teacher.subjects.map((subject, idx) => (
                      <Badge key={idx} variant="default" data-testid={`badge-subject-${idx}`}>
                        {subject}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {teacher.sections && teacher.sections.length > 0 && (
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-2">Classes</h3>
                  <div className="flex flex-wrap gap-2">
                    {teacher.sections.map((section, idx) => (
                      <Badge key={idx} variant="outline" data-testid={`badge-section-${idx}`}>
                        {section}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {teacher.academicAchievements && teacher.academicAchievements.length > 0 && (
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-2">Certificates & Achievements</h3>
                  <div className="flex flex-wrap gap-2">
                    {teacher.academicAchievements.map((achievement, idx) => (
                      <Badge key={idx} variant="secondary" data-testid={`badge-achievement-${idx}`}>
                        {achievement}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {teacher.description && (
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-2">About</h3>
                  <p className="text-sm leading-relaxed" data-testid="text-description">
                    {teacher.description}
                  </p>
                </div>
              )}

              {user?.role === "admin" && teacher.adminNotes && (
                <div className="p-4 bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-200 dark:border-yellow-900 rounded-md">
                  <h3 className="text-sm font-semibold text-yellow-900 dark:text-yellow-200 mb-2">Admin Notes</h3>
                  <p className="text-sm text-yellow-800 dark:text-yellow-300" data-testid="text-admin-notes">
                    {teacher.adminNotes}
                  </p>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Rate Button - Only for logged in non-visitor users */}
      {canRate && (
        <div className="mb-6 flex justify-end">
          <Button 
            onClick={handleOpenFeedbackDialog}
            variant={existingFeedback ? "default" : "outline"}
            data-testid="button-rate"
          >
            {existingFeedback ? "Edit Feedback" : "Rate"}
          </Button>
        </div>
      )}

      {/* Feedback Dialog */}
      <Dialog open={feedbackDialogOpen} onOpenChange={setFeedbackDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="dialog-feedback">
          <DialogHeader>
            <DialogTitle>Submit Feedback for {teacher.name}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmitFeedback} className="space-y-6">
            {/* Rating Questions */}
            {[
              { key: "clarity", label: "Clarity of Instruction" },
              { key: "instruction", label: "Quality of Instruction" },
              { key: "communication", label: "Communication Skills" },
              { key: "patience", label: "Patience & Understanding" },
              { key: "motivation", label: "Student Motivation" },
              { key: "improvement", label: "Encourages Improvement" },
            ].map(({ key, label }) => (
              <div key={key} className="space-y-2">
                <Label className="text-sm font-medium">{label}</Label>
                <RadioGroup
                  value={feedback[key as keyof TeacherFeedback]?.toString()}
                  onValueChange={(value) =>
                    setFeedback({ ...feedback, [key]: parseInt(value) })
                  }
                  className="flex flex-wrap gap-x-4 gap-y-2"
                >
                  {[1, 2, 3, 4, 5].map((rating) => (
                    <div key={rating} className="flex items-center space-x-2">
                      <RadioGroupItem value={rating.toString()} id={`${key}-${rating}`} />
                      <Label htmlFor={`${key}-${rating}`} className="cursor-pointer">
                        {rating}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </div>
            ))}

            {/* Optional Notes */}
            <div className="space-y-2">
              <Label htmlFor="notes" className="text-sm font-medium">
                Additional Notes (Optional)
              </Label>
              <Textarea
                id="notes"
                placeholder="Share any additional thoughts..."
                value={feedback.notes}
                onChange={(e) => setFeedback({ ...feedback, notes: e.target.value })}
                rows={4}
              />
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setFeedbackDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Submitting..." : "Submit Feedback"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Profile Dialog - Only for profile owners */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="max-w-lg" data-testid="dialog-edit-profile">
          <DialogHeader>
            <DialogTitle>Edit Your Profile</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="space-y-6">
            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="edit-description" className="text-sm font-medium">
                About Me
              </Label>
              <Textarea
                id="edit-description"
                placeholder="Tell students about yourself..."
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                rows={4}
                data-testid="input-edit-description"
              />
            </div>

            {/* Academic Achievements */}
            <div className="space-y-2">
              <Label className="text-sm font-medium">Certificates & Achievements</Label>
              <div className="flex flex-wrap gap-2 mb-2">
                {editForm.academicAchievements.map((achievement, idx) => (
                  <Badge key={idx} variant="secondary" className="flex items-center gap-1">
                    {achievement}
                    <button
                      type="button"
                      onClick={() => removeAchievement(idx)}
                      className="ml-1 hover:text-destructive"
                      data-testid={`button-remove-achievement-${idx}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </Badge>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Add achievement..."
                  value={newAchievement}
                  onChange={(e) => setNewAchievement(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addAchievement();
                    }
                  }}
                  data-testid="input-new-achievement"
                />
                <Button type="button" variant="outline" onClick={addAchievement} data-testid="button-add-achievement">
                  Add
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={editProfileMutation.isPending} data-testid="button-save-profile">
                {editProfileMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Feedback Statistics - Visible to all users */}
      {feedbackStats && feedbackStats.count > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Feedback Statistics</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Based on {feedbackStats.count} feedback submission{feedbackStats.count !== 1 ? "s" : ""}
              </p>
              <div className="w-full h-72 sm:h-96 flex justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart
                    data={[
                      {
                        name: "Clarity",
                        value: feedbackStats.averages.clarity,
                      },
                      {
                        name: "Instruction",
                        value: feedbackStats.averages.instruction,
                      },
                      {
                        name: "Communication",
                        value: feedbackStats.averages.communication,
                      },
                      {
                        name: "Patience",
                        value: feedbackStats.averages.patience,
                      },
                      {
                        name: "Motivation",
                        value: feedbackStats.averages.motivation,
                      },
                      {
                        name: "Improvement",
                        value: feedbackStats.averages.improvement,
                      },
                    ]}
                    margin={{ top: 16, right: 24, bottom: 16, left: 24 }}
                  >
                    <PolarGrid stroke="currentColor" strokeOpacity={0.2} />
                    <PolarAngleAxis
                      dataKey="name"
                      tick={{ fontSize: 11 }}
                      stroke="currentColor"
                      strokeOpacity={0.5}
                    />
                    <PolarRadiusAxis
                      domain={[0, 5]}
                      tick={{ fontSize: 12 }}
                      stroke="currentColor"
                      strokeOpacity={0.5}
                    />
                    <Radar
                      name="Average Rating"
                      dataKey="value"
                      stroke="hsl(var(--primary))"
                      fill="hsl(var(--primary))"
                      fillOpacity={0.3}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

    </div>
  );
}
