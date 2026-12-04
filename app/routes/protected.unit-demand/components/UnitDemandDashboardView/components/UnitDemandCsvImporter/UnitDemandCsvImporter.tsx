import { Download, FileSpreadsheet, Upload } from "lucide-react";
import React from "react";
import { Form, useNavigation } from "react-router";

import { Button, buttonVariants } from "~/components/ui/button";
import type { UnitDemandCsvImporterProps } from "./UnitDemandCsvImporter.types";

export function UnitDemandCsvImporter({
  actionData,
  canMutate,
}: UnitDemandCsvImporterProps) {
  const navigation = useNavigation();
  const [selectedFileName, setSelectedFileName] = React.useState<string | null>(
    null,
  );
  const hasSelectedCsv =
    selectedFileName !== null &&
    selectedFileName.toLowerCase().endsWith(".csv");
  const isPending =
    navigation.state !== "idle" &&
    navigation.formData?.get("intent") === "csv-import-forecasts";

  if (!canMutate) return null;

  return (
    <section
      aria-labelledby="csv-forecast-import-heading"
      className="mb-6 rounded-md border border-primary/30 bg-primary/5 px-4 py-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-primary" />
            <h2
              id="csv-forecast-import-heading"
              className="text-sm font-semibold"
            >
              Upload forecast CSV
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Import up to 1,000 daily forecasts at once. Invalid files do not
            save any rows.
          </p>
        </div>
        <a
          href="/templates/unit-demand-forecasts.csv"
          download
          className={buttonVariants({
            variant: "outline",
            size: "sm",
            className: "cursor-pointer",
          })}
        >
          <Download data-icon="inline-start" />
          Download template
        </a>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Required columns: Date, Product, and Forecasted Units. Sales Channel is
        optional and defaults to Amazon. Use YYYY-MM-DD or M/D/YYYY dates;
        products can use any name shown in the dashboard or its slug.
      </p>
      <Form
        method="post"
        encType="multipart/form-data"
        className="mt-3 flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="intent" value="csv-import-forecasts" />
        <div className="grid min-w-64 flex-1 gap-1">
          <label className="grid gap-1 text-sm font-medium">
            <span className="text-xs text-muted-foreground">CSV file</span>
            <input
              type="file"
              name="forecastCsv"
              accept=".csv,text/csv"
              className="h-9 cursor-pointer rounded-md border border-input bg-background px-2 py-1 text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium"
              required
              onChange={(event: React.ChangeEvent<HTMLInputElement>): void => {
                setSelectedFileName(
                  event.currentTarget.files?.[0]?.name ?? null,
                );
              }}
            />
          </label>
          <CsvSelectionSummary selectedFileName={selectedFileName} />
        </div>
        <Button
          type="submit"
          className="cursor-pointer"
          disabled={isPending || !hasSelectedCsv}
        >
          <Upload data-icon="inline-start" />
          {isPending ? "Importing CSV" : "Import CSV"}
        </Button>
      </Form>
      <CsvImportResult actionData={actionData} />
    </section>
  );
}

function CsvSelectionSummary({
  selectedFileName,
}: {
  selectedFileName: string | null;
}) {
  if (selectedFileName === null) {
    return (
      <span className="text-xs text-muted-foreground">
        Select a .csv file to enable import.
      </span>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">
      Selected:{" "}
      <span className="font-medium text-foreground">{selectedFileName}</span>
    </span>
  );
}

function CsvImportResult({
  actionData,
}: {
  actionData: UnitDemandCsvImporterProps["actionData"];
}) {
  if (
    actionData?.status !== "success" ||
    actionData.importResult === undefined
  ) {
    return null;
  }

  return (
    <p className="mt-3 text-xs font-medium text-emerald-700" role="status">
      Imported {actionData.importResult.savedCount} forecast rows from{" "}
      {actionData.importResult.fileName}.
    </p>
  );
}
