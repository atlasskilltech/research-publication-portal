"use client";

import { useRole } from "@/components/layout/RoleContext";
import SubmissionsList from "@/components/papers/SubmissionsList";

export default function SubmissionsPage() {
  const { realRole } = useRole();
  const isAdmin = realRole === "administrator";
  return (
    <SubmissionsList
      manage={isAdmin}
      eyebrow={isAdmin ? "Administration" : "Your submissions"}
      title={isAdmin ? "All submissions" : "My papers"}
      emptyMessage="Your submitted papers will appear here."
    />
  );
}
