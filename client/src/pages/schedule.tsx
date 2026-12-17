import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Calendar, Clock, User as UserIcon, BookOpen, Edit, Save, X } from "lucide-react";
import { useState, useMemo } from "react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Teacher = {
  id: string;
  name: string;
  subjects?: string[] | null;
  sections?: string[] | null;
};

// Predefined subjects list
const SUBJECTS = [
  "Math",
  "R.E.",
  "P.E.",
  "Social Studies",
  "Biology",
  "Chemistry",
  "Physics",
  "Arabic",
  "English",
  "French",
  "B.P.C.",
  "Finance",
  "Geology",
  "Computer Science",
  "Arts",
  "Moralism",
  "Library",
] as const;

type Schedule = {
  id: string;
  scopeId: string;
  dayOfWeek: number;
  periodNumber: number;
  teacherName: string | null;
  subject: string | null;
};

type User = {
  id: string;
  grade: number | null;
  className: string | null;
  role: "student" | "admin" | "teacher";
  teacherProfileId?: string | null;
  canEditSchedules?: boolean;
};

type Scope = {
  id: string;
  name: string;
  type: "global" | "stage" | "section";
};

type Event = {
  id: string;
  title: string;
  description: string | null;
  eventType: string;
  scopeId: string | null;
  startTime: string;
  endTime: string | null;
  location: string | null;
  imageUrl: string | null;
  createdById: string;
  createdAt: string;
};

type RSVP = {
  eventId: string;
};

export default function SchedulePage() {
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [editedSchedules, setEditedSchedules] = useState<Record<string, { subject: string | null; teacherName: string | null }>>({});
  const [selectedTeacherSection, setSelectedTeacherSection] = useState<string | null>(null);

  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  const { data: scopes } = useQuery<Scope[]>({
    queryKey: ["/api/scopes"],
  });

  const { data: digitalKeys = [] } = useQuery<{ scopeId: string }[]>({
    queryKey: ["/api/keys"],
    enabled: !!user,
  });

  const { data: events = [] } = useQuery<Event[]>({
    queryKey: ["/api/events"],
  });

  const { data: rsvps = [] } = useQuery<RSVP[]>({
    queryKey: ["/api/rsvps"],
    enabled: !!user,
  });

  const { data: teachers = [] } = useQuery<Teacher[]>({
    queryKey: ["/api/teachers"],
    enabled: !!user,
  });

  // For teachers: fetch their profile to get assigned sections
  const { data: teacherProfile } = useQuery<Teacher>({
    queryKey: ["/api/teachers", user?.teacherProfileId],
    queryFn: async () => {
      if (!user?.teacherProfileId) return null;
      const response = await fetch(`/api/teachers/${user.teacherProfileId}`);
      if (!response.ok) return null;
      return response.json();
    },
    enabled: !!user?.teacherProfileId && user.role === "teacher",
  });

  // For teachers: get all their assigned class sections
  const teacherSections = teacherProfile?.sections || [];

  // Only teacher admins, the principal and the owner edit schedules; they can open any class
  const isEditor = !!user?.canEditSchedules;
  const allSections = useMemo(
    () =>
      (scopes ?? [])
        .filter((s) => s.type === "section" && s.name.startsWith("Class "))
        .map((s) => s.name.slice("Class ".length))
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
    [scopes],
  );
  const pickableSections = isEditor ? allSections : teacherSections;
  const ownSection = user?.grade && user?.className ? `${user.grade}-${user.className}` : null;
  
  // Default class: the editor's own class if they have one, else the first in the list
  const currentSection =
    selectedTeacherSection ||
    (isEditor && ownSection && allSections.includes(ownSection) ? ownSection : null) ||
    (teacherSections.length > 0 && teacherSections[0]) ||
    (pickableSections.length > 0 ? pickableSections[0] : null);

  // Find user's class scope - for students use grade/className, for teachers and editors the picked class
  const isTeacher = user?.role === "teacher";
  const usesPicker = isTeacher || isEditor;
  
  const classScope = usesPicker && currentSection
    ? scopes?.find((s) => s.name === `Class ${currentSection}`)
    : scopes?.find((s) => s.name === `Class ${user?.grade}-${user?.className}`);

  // Find user's grade scope (for students only)
  const gradeScope = !isTeacher 
    ? scopes?.find((s) => s.type === "stage" && s.name === `Grade ${user?.grade}`)
    : null;

  const { data: schedules = [], isLoading: schedulesLoading } = useQuery<Schedule[]>({
    queryKey: ["/api/schedules", classScope?.id],
    queryFn: async () => {
      if (!classScope?.id) return [];
      const response = await fetch(`/api/schedules/${classScope.id}`);
      if (!response.ok) throw new Error("Failed to fetch schedules");
      return response.json();
    },
    enabled: !!classScope?.id,
  });

  // Check if user can edit (admin, teacher, or has access to class scope)
  const canEdit = isEditor;

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!classScope?.id) throw new Error("No class scope");
      
      // Only send slots that were actually edited (exist in editedSchedules)
      const updates = Object.entries(editedSchedules).map(([key, value]) => {
        const [dayStr, periodStr] = key.split('-');
        return {
          dayOfWeek: parseInt(dayStr),
          periodNumber: parseInt(periodStr),
          subject: value.subject || null,
          teacherName: value.teacherName || null,
        };
      });

      // Only send if there are actual changes
      if (updates.length === 0) {
        setIsEditing(false);
        return { message: "No changes to save" };
      }

      return apiRequest("PATCH", `/api/schedules/${classScope.id}/bulk`, { updates });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/schedules", classScope?.id] });
      setIsEditing(false);
      setEditedSchedules({});
      toast({
        title: "Schedule updated",
        description: "Your timetable has been saved successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update schedule. Please try again.",
        variant: "destructive",
      });
    },
  });

  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"];
  const periods = [1, 2, 3, 4, 5, 6, 7];

  const getScheduleForSlot = (dayIndex: number, periodNum: number): Schedule | undefined => {
    return schedules.find(
      (s) => s.dayOfWeek === dayIndex + 1 && s.periodNumber === periodNum
    );
  };

  const getEditedValue = (dayIndex: number, periodNum: number, field: 'subject' | 'teacherName') => {
    const key = `${dayIndex + 1}-${periodNum}`;
    if (editedSchedules[key]) {
      return editedSchedules[key][field];
    }
    const schedule = getScheduleForSlot(dayIndex, periodNum);
    return schedule?.[field] || null;
  };

  const updateScheduleSlot = (dayIndex: number, periodNum: number, field: 'subject' | 'teacherName', value: string | null) => {
    const key = `${dayIndex + 1}-${periodNum}`;
    setEditedSchedules(prev => ({
      ...prev,
      [key]: {
        subject: field === 'subject' ? value : (prev[key]?.subject || getScheduleForSlot(dayIndex, periodNum)?.subject || null),
        teacherName: field === 'teacherName' ? value : (prev[key]?.teacherName || getScheduleForSlot(dayIndex, periodNum)?.teacherName || null),
      }
    }));
  };

  // Get teachers who teach the selected subject in the user's section
  const getTeachersForSubjectAndSection = (subject: string | null): Teacher[] => {
    const userSection = usesPicker ? currentSection : ownSection;
    if (!subject || !userSection) return [];
    return teachers.filter(
      (teacher) =>
        teacher.subjects?.includes(subject) &&
        teacher.sections?.includes(userSection)
    );
  };

  // Get events for calendar (RSVPed events + class/grade events)
  const rsvpedEventIds = useMemo(() => new Set(rsvps.map(r => r.eventId)), [rsvps]);
  
  const relevantEvents = useMemo(() => {
    return events.filter(event => {
      // Show if user RSVPed
      if (rsvpedEventIds.has(event.id)) return true;
      // Show if event is for user's class or grade
      if (event.scopeId === classScope?.id || event.scopeId === gradeScope?.id) return true;
      return false;
    });
  }, [events, rsvpedEventIds, classScope?.id, gradeScope?.id]);

  // Generate calendar dates (yesterday + next 13 days = 14 days = 2 rows)
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  
  const calendarDates: Date[] = [];
  for (let i = 0; i < 14; i++) {
    const date = new Date(yesterday);
    date.setDate(date.getDate() + i);
    calendarDates.push(date);
  }

  // Group events by date
  const eventsByDate = new Map<string, Event[]>();
  relevantEvents.forEach(event => {
    const eventDate = new Date(event.startTime).toDateString();
    if (!eventsByDate.has(eventDate)) {
      eventsByDate.set(eventDate, []);
    }
    eventsByDate.get(eventDate)!.push(event);
  });

  if (userLoading) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="max-w-7xl mx-auto p-6">
          <Skeleton className="h-10 w-64 mb-6" />
          <Skeleton className="h-96 w-full" />
        </div>
      </div>
    );
  }

  // Teachers see a different view - they don't need grade/className
  if (!usesPicker && (!user?.grade || !user?.className)) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="max-w-7xl mx-auto p-6">
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <Calendar className="w-12 h-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">No Schedule Available</h3>
              <p className="text-sm text-muted-foreground max-w-md">
                You need to be assigned to a grade and class to view your schedule.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }
  
  // Teachers without assigned sections see a different message
  if (isTeacher && !isEditor && teacherSections.length === 0) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="max-w-7xl mx-auto p-6">
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <Calendar className="w-12 h-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">No Classes Assigned</h3>
              <p className="text-sm text-muted-foreground max-w-md">
                You have no class sections assigned yet. Contact your administrator to assign your teaching schedule.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto scrollbar-thin">
      <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6 py-3 sm:py-4 md:py-6 space-y-4 sm:space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2 sm:gap-3">
              <Calendar className="w-6 h-6 sm:w-8 sm:h-8" />
              <span className="truncate">{isTeacher ? "Teaching Schedule" : "Schedule & Events"}</span>
            </h1>
            <p className="text-muted-foreground mt-2 text-sm sm:text-base truncate">
              {isTeacher ? (
                <>Teaching {teacherSections.length} class{teacherSections.length !== 1 ? "es" : ""} • {teacherProfile?.subjects?.join(", ") || "No subjects assigned"}</>
              ) : (
                <>Class {usesPicker ? currentSection : `${user.grade}-${user.className}`} • {relevantEvents.length} upcoming events</>
              )}
            </p>
          </div>
          
          {/* Section selector for teachers */}
          {usesPicker && pickableSections.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Viewing:</span>
              <Select
                value={currentSection || ""}
                onValueChange={(value) => {
                  setSelectedTeacherSection(value);
                  setEditedSchedules({});
                  setIsEditing(false);
                }}
              >
                <SelectTrigger className="w-[140px]" data-testid="select-teacher-section">
                  <SelectValue placeholder="Select class" />
                </SelectTrigger>
                <SelectContent>
                  {pickableSections.map((section) => (
                    <SelectItem key={section} value={section}>
                      Class {section}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {/* Calendar with Events */}
        <Card>
          <CardHeader className="pb-3 sm:pb-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-start justify-between gap-2 sm:gap-4">
              <div className="min-w-0">
                <CardTitle className="text-lg sm:text-xl">Upcoming Events</CardTitle>
                <CardDescription className="text-xs sm:text-sm">
                  Showing events you're attending and events for your class/grade
                </CardDescription>
              </div>
              <div className="text-right text-sm sm:text-base font-semibold whitespace-nowrap flex-shrink-0">
                {today.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-7 gap-2">
              {calendarDates.map((date, idx) => {
                const dateStr = date.toDateString();
                const dayEvents = eventsByDate.get(dateStr) || [];
                const isToday = dateStr === today.toDateString();
                const isPast = date < today && !isToday;

                return (
                  <div
                    key={idx}
                    className={`p-2.5 sm:p-3 rounded-lg border-2 text-center transition-all ${
                      isToday 
                        ? 'bg-gradient-to-b from-primary/20 to-primary/10 border-primary shadow-md' 
                        : isPast 
                          ? 'bg-muted/30 border-muted/40 opacity-75' 
                          : 'bg-card border-border hover:border-primary/50 hover:shadow-md hover:bg-accent/5'
                    }`}
                    data-testid={`calendar-day-${idx}`}
                  >
                    <div className={`text-xs font-semibold mb-1 ${isToday ? 'text-primary font-bold' : 'text-muted-foreground'}`}>
                      {date.toLocaleDateString('en-US', { weekday: 'short' })}
                    </div>
                    <div className={`text-xl sm:text-2xl font-bold ${isToday ? 'text-primary' : ''}`}>
                      {date.getDate()}
                    </div>
                    <div className="mt-2 space-y-1">
                      {dayEvents.slice(0, 1).map(event => {
                        const isRsvped = rsvpedEventIds.has(event.id);
                        return (
                          <Link
                            key={event.id}
                            href={`/events/${event.id}`}
                            data-testid={`link-event-badge-${event.id}`}
                          >
                            <div
                              className={`text-xs p-1.5 rounded-md font-medium truncate cursor-pointer transition-all hover-elevate ${
                                isRsvped ? 'bg-gradient-to-r from-primary to-primary/80 text-primary-foreground shadow-md font-semibold' : 'bg-gradient-to-r from-accent/90 to-accent/70 text-accent-foreground shadow-sm'
                              }`}
                              title={event.title}
                            >
                              {event.title}
                            </div>
                          </Link>
                        );
                      })}
                      {dayEvents.length > 1 && (
                        <div className="text-xs font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded inline-block">
                          +{dayEvents.length - 1} more
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Timetable */}
        {schedulesLoading ? (
          <Card>
            <CardContent className="p-6">
              <Skeleton className="h-96 w-full" />
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader className="pb-3 sm:pb-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-2">
                <div className="min-w-0">
                  <CardTitle className="text-lg sm:text-xl">Weekly Timetable</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">
                    {schedules.length > 0
                      ? `${schedules.length} class periods scheduled`
                      : "No schedule entries yet"}
                  </CardDescription>
                </div>
                {canEdit && (
                  <div className="flex gap-2 flex-shrink-0">
                    {isEditing ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setIsEditing(false);
                            setEditedSchedules({});
                          }}
                          data-testid="button-cancel-edit"
                        >
                          <X className="w-4 h-4 mr-2" />
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => saveMutation.mutate()}
                          disabled={saveMutation.isPending}
                          data-testid="button-save-schedule"
                        >
                          <Save className="w-4 h-4 mr-2" />
                          {saveMutation.isPending ? "Saving..." : "Save Changes"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => setIsEditing(true)}
                        data-testid="button-edit-schedule"
                      >
                        <Edit className="w-4 h-4 mr-2" />
                        Edit Schedule
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto scrollbar-thin -mx-6 sm:mx-0">
                <table className="w-full border-collapse text-sm sm:text-base">
                  <thead>
                    <tr className="border-b-2 border-border">
                      <th className="p-2 sm:p-3 text-left text-xs sm:text-sm font-semibold bg-gradient-to-r from-primary/15 to-primary/10 text-primary sticky left-0 z-10 border-r">Period</th>
                      {days.map((day) => (
                        <th key={day} className="p-2 sm:p-3 text-center text-xs sm:text-sm font-semibold bg-gradient-to-b from-accent/10 to-accent/5 text-accent-foreground whitespace-nowrap">
                          <span className="hidden sm:inline">{day}</span>
                          <span className="sm:hidden">{day.substring(0, 3)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {periods.map((period) => (
                      <tr key={period} className="border-b hover:bg-accent/5 transition-colors">
                        <td className="p-2 sm:p-3 text-xs sm:text-sm font-medium bg-gradient-to-r from-primary/10 to-primary/5 sticky left-0 z-10 border-r text-primary">
                          <div className="flex items-center gap-1 sm:gap-2">
                            <Clock className="w-3 h-3 sm:w-4 sm:h-4 flex-shrink-0" />
                            <span className="hidden sm:inline">Period {period}</span>
                            <span className="sm:hidden">P{period}</span>
                          </div>
                        </td>
                        {days.map((day, dayIndex) => {
                          const currentSubject = getEditedValue(dayIndex, period, 'subject');
                          const currentTeacher = getEditedValue(dayIndex, period, 'teacherName');

                          return (
                            <td
                              key={day}
                              className="p-1 sm:p-2 text-xs sm:text-sm"
                              data-testid={`schedule-cell-${dayIndex + 1}-${period}`}
                            >
                              {isEditing ? (
                                <div className="space-y-1 p-1 sm:p-2">
                                  <Select
                                    value={currentSubject || "NONE"}
                                    onValueChange={(value) => {
                                      const newSubject = value === "NONE" ? null : value;
                                      updateScheduleSlot(dayIndex, period, 'subject', newSubject);
                                      // Reset teacher when subject changes
                                      updateScheduleSlot(dayIndex, period, 'teacherName', null);
                                    }}
                                  >
                                    <SelectTrigger className="h-7 sm:h-8 text-xs">
                                      <SelectValue placeholder="Select subject" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="NONE">None</SelectItem>
                                      {SUBJECTS.map((subject) => (
                                        <SelectItem key={subject} value={subject}>
                                          {subject}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  
                                  {currentSubject && (
                                    <Select
                                      value={currentTeacher || "NONE"}
                                      onValueChange={(value) =>
                                        updateScheduleSlot(dayIndex, period, 'teacherName', value === "NONE" ? null : value)
                                      }
                                    >
                                      <SelectTrigger className="h-7 sm:h-8 text-xs">
                                        <SelectValue placeholder="Select teacher" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="NONE">None</SelectItem>
                                        {getTeachersForSubjectAndSection(currentSubject).map((teacher) => (
                                          <SelectItem key={teacher.id} value={teacher.name}>
                                            {teacher.name}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  )}
                                </div>
                              ) : currentSubject ? (
                                <div className="space-y-0.5 p-1 sm:p-2 rounded-lg border-2 border-accent/50 bg-gradient-to-br from-accent/15 to-accent/5 hover-elevate">
                                  <div className="flex items-center gap-1 font-semibold line-clamp-1 text-accent-foreground">
                                    <BookOpen className="w-3 h-3 flex-shrink-0" />
                                    <span className="truncate text-xs sm:text-sm">{currentSubject}</span>
                                  </div>
                                  {currentTeacher && (
                                    <div className="flex items-center gap-1 text-accent-foreground/70 line-clamp-1 text-xs">
                                      <UserIcon className="w-3 h-3 flex-shrink-0" />
                                      <span className="truncate">{currentTeacher}</span>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="p-1 sm:p-2 text-center text-muted-foreground">
                                  —
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {schedules.length === 0 && !isEditing && (
                <div className="mt-8 text-center">
                  <Calendar className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                  <p className="text-sm text-muted-foreground">
                    No schedule entries have been created yet for your class.
                  </p>
                  {canEdit && (
                    <p className="text-sm text-muted-foreground mt-2">
                      Click "Edit Schedule" to start building your timetable.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
