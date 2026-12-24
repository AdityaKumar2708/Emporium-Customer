import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { CustomerCommunicationWidget } from './shared/customer-communication-widget/customer-communication-widget';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, CustomerCommunicationWidget],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {}
