import { Component, OnInit, ViewChild } from '@angular/core';
import { AbstractControl, ReactiveFormsModule, UntypedFormControl, UntypedFormGroup, ValidationErrors } from '@angular/forms';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { Title } from '@angular/platform-browser';

import { LogsService } from 'src/app/logs/logs.service';
import { LogSummary } from 'src/app/logs/models/log-summary';
import { EncounterSummary } from 'src/app/logs/models/encounter-summary';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss']
})
export class HomeComponent implements OnInit {
  @ViewChild('selectEncounter') public encounterSelect!: MatSelect;
  @ViewChild('selectPlayer') public playerSelect!: MatSelect;
  public summary: LogSummary|undefined;
  public form: UntypedFormGroup;
  public searching = false;
  public encounters!: EncounterSummary[];

  private logId?: string;

  constructor(private logs: LogsService,
              private router: Router,
              private title: Title) {
    this.form = new UntypedFormGroup({
      log: new UntypedFormControl(null, this.validateLogId),
      encounter: new UntypedFormControl({ value: null, disabled: true }),
      player: new UntypedFormControl({ value: null, disabled: true })
    });
  }

  ngOnInit() {
    this.title.setTitle('Forever Rogue Analyzer');
    this.player.valueChanges.subscribe(() => {
      this.filterEncounters();
    })
  }

  get log() {
    return this.form.get('log');
  }

  get encounter() {
    return this.form.get('encounter') as UntypedFormControl;
  }

  get player() {
    return this.form.get('player') as UntypedFormControl;
  }

  validateLogId = (control: AbstractControl): ValidationErrors | null => {
    if (control.dirty && this.logs.extractLogId(control.value) === null) {
      return { 'invalid': true };
    }

    return null;
  }

  loadReport() {
    const logId = this.logs.extractLogId(this.log?.value);
    if (!logId) {
      return;
    }

    this.searching = true;
    this.logs.getSummary(logId).subscribe({
      next: (summary) => {
        this.searching = false;
        this.logId = logId;

        this.summary = summary;

        this.log?.markAsPristine();

        this.encounter.enable();
        this.player.enable();

        if (summary.rogues.length === 1) {
          this.player.setValue(summary.rogues[0].id);
          this.encounterSelect.focus();
        } else {
          this.playerSelect.focus();
        }

        this.filterEncounters();
      },
      error: (err: string) => {
        this.searching = false;
        this.logId = undefined;

        this.summary = undefined;
        this.log?.setErrors({ wcl: err });
        this.log?.markAsTouched();
      }
    });
  }

  get formComplete() {
    return this.summary && this.encounter?.value && this.player?.value;
  }

  analyze(event: Event) {
    event.preventDefault();
    const player = this.summary?.getActor(this.player?.value);

    this.router.navigateByUrl(`report/${this.logId}/${player?.routeId}/${this.encounter?.value}`);
  }

  /** M1: open the data check page for the chosen Rogue and fight */
  checkData(event: Event) {
    event.preventDefault();
    const player = this.summary?.getActor(this.player?.value);

    this.router.navigateByUrl(`check/${this.logId}/${player?.routeId}/${this.encounter?.value}`);
  }

  private filterEncounters() {
    const playerId = this.player.value;
    this.encounters = playerId ?
      this.summary!.getActorEncounters(this.player.value) :
      this.summary?.encounters as EncounterSummary[];
  }
}
