"use client";

import React, { useRef, useState } from "react";
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  X,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { ParsedSheet, parseSpreadsheetFile } from "@/lib/shopifySchema";

export interface FileDropzoneProps {
  id: string;
  label: string;
  sublabel: string;
  accept: string;
  acceptHint: string;
  badge?: string;
  sheet: ParsedSheet | null;
  onSheetLoaded: (sheet: ParsedSheet) => void;
  onClear: () => void;
}

export function FileDropzone({
  id,
  label,
  sublabel,
  accept,
  acceptHint,
  badge,
  sheet,
  onSheetLoaded,
  onClear,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setIsParsing(true);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (parsed.headers.length === 0) {
        setError("The file appears to be empty or has no header row.");
      } else {
        onSheetLoaded(parsed);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not parse file.";
      setError(`Failed to read file: ${message}`);
    } finally {
      setIsParsing(false);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    void handleFile(file);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  return (
    <div className="flex flex-col">
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />

      {sheet ? (
        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-xs transition-colors">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {badge ? (
                    <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {badge}
                    </span>
                  ) : null}
                  <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    Loaded Locally
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-slate-900 break-all">
                  {sheet.fileName}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span className="font-data font-medium text-slate-800">
                    {sheet.rows.length.toLocaleString()} rows
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="font-data font-medium text-slate-800">
                    {sheet.headers.length} columns
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="uppercase font-data text-slate-500">
                    .{sheet.sourceFormat}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
                title="Replace file"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Replace
              </button>
              <button
                type="button"
                onClick={onClear}
                className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 transition-colors cursor-pointer"
                aria-label={`Remove ${label}`}
                title="Remove file"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          className={`group rounded-xl border-2 border-dashed p-5 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 ${
            isDragging
              ? "border-emerald-500 bg-emerald-50/70"
              : "border-slate-300 bg-white hover:border-emerald-400 hover:bg-slate-50/70"
          }`}
        >
          <div className="flex items-start gap-4">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                isDragging
                  ? "border-emerald-300 bg-emerald-100 text-emerald-700"
                  : "border-slate-200 bg-slate-50 text-slate-600 group-hover:border-emerald-200 group-hover:bg-emerald-50 group-hover:text-emerald-700"
              }`}
            >
              {isParsing ? (
                <RefreshCw className="h-5 w-5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-5 w-5" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {badge ? (
                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {badge}
                  </span>
                ) : null}
                <h3 className="text-sm font-semibold text-slate-900">{label}</h3>
              </div>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{sublabel}</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 group-hover:border-emerald-300 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                  <Upload className="h-3.5 w-3.5" />
                  {isParsing ? "Reading file..." : "Browse file or drag & drop"}
                </span>
                <span className="text-xs text-slate-500 font-data">{acceptHint}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {error ? (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}
